import { rupees } from "@/src/domain/money";

/** A tool call, as it appears in a chat message. */
export interface ToolPart {
  type: "dynamic-tool";
  toolName: string;
  toolCallId: string;
  state: string;
  input?: any;
  output?: any;
}

/** One readable line per tool call. Opening it shows exactly what was sent. */
export function ToolLine({ part }: { part: ToolPart }) {
  const { output } = part;
  const refused = output && !output.ok && output.code !== "SECOND_YES_NEEDED";
  const state = !output ? "running" : refused ? "refused" : "done";
  return (
    <details className={`tool tool-${state}`}>
      <summary>{describe(part)}</summary>
      <pre>
        {part.toolName} {JSON.stringify(part.input ?? {}, null, 2)}
        {output && !output.ok && `\n\n${output.code}: ${output.message}`}
      </pre>
    </details>
  );
}

function describe({ toolName, input = {}, output }: ToolPart): string {
  if (output?.code === "SECOND_YES_NEEDED") return "Checked the total and asked you again";
  if (output && !output.ok) return `Stopped: ${output.message}`;
  switch (toolName) {
    case "search_restaurants": {
      const wanted = [
        input.query,
        input.cuisine,
        input.min_spice && "spicy",
        input.max_spice !== undefined && "mild",
        input.max_price && `up to ${rupees(input.max_price)}`,
        input.max_eta_minutes && `within ${input.max_eta_minutes} minutes`,
        input.diet,
        input.avoid_allergens?.length && `no ${input.avoid_allergens.join(" or ")}`,
      ].filter(Boolean);
      const filters = wanted.length ? `: ${wanted.join(", ")}` : "";
      return output ? `Found ${output.total_dishes || "no"} dishes${filters}` : `Searching${filters}`;
    }
    case "get_menu":
      return output ? `Read the menu at ${output.restaurant.name}` : "Reading a menu";
    case "add_to_cart":
      if (!output) return "Updating your cart";
      return output.items.length ? `Updated your cart, now ${rupees(output.total)}` : "Emptied your cart";
    case "view_cart":
      return "Checked your cart";
    case "preview_order":
      return output ? "Checked every dish and prepared the bill" : "Preparing the bill";
    case "place_order":
      return output ? "Placed the order" : "Placing the order";
    case "track_order":
      return "Checked your order";
    case "cancel_order":
      return output ? "Cancelled the order" : "Cancelling the order";
    default:
      return toolName;
  }
}

"use client";

import { rupees } from "@/src/domain/money";
import { Icon, type IconName } from "./icons";

/** A tool call, as it appears in a chat message. */
export interface ToolPart {
  type: "dynamic-tool";
  toolName: string;
  toolCallId: string;
  state: string;
  input?: any;
  output?: any;
}

export interface ReplyInfo {
  llm?: { model: string; input: number; output: number }[];
  ms?: number;
}

const ICONS: Record<string, IconName> = {
  search_restaurants: "search",
  get_menu: "menu",
  add_to_cart: "cart",
  view_cart: "cart",
  preview_order: "bill",
  place_order: "check",
  track_order: "scooter",
  cancel_order: "cross",
};

/**
 * What Genie did for one message, one line per tool call, and who answered:
 * an AI model, or code alone. Opening a line shows exactly what was sent.
 */
export function Trail({ parts, info }: { parts: ToolPart[]; info?: ReplyInfo }) {
  const steps = parts.filter((part) => part.toolName !== "view_cart");
  const who = answeredBy(info);
  if (steps.length === 0 && !who) return null;
  return (
    <div className="trail">
      {steps.map((part) => {
        const refused = part.output && !part.output.ok && part.output.code !== "SECOND_YES_NEEDED";
        return (
          <details key={part.toolCallId} className={!part.output ? "running" : refused ? "refused" : "done"}>
            <summary>
              <Icon name={refused ? "stop" : (ICONS[part.toolName] ?? "cpu")} size={15} />
              <span>{describe(part)}</span>
            </summary>
            <pre>
              <b>{part.toolName}</b> {JSON.stringify(part.input ?? {}, null, 2)}
              {part.output && !part.output.ok && `\n\n${part.output.code}: ${part.output.message}`}
            </pre>
          </details>
        );
      })}
      {who && <p className="who"><Icon name="cpu" size={13} /> {who}</p>}
    </div>
  );
}

function answeredBy(info?: ReplyInfo): string | undefined {
  if (!info || info.ms === undefined) return undefined;
  const seconds = `${(info.ms / 1000).toFixed(1)} s`;
  const models = [...new Set((info.llm ?? []).map((step) => modelName(step.model)))];
  return models.length ? `${models.join(" then ")}, ${seconds}` : `Handled by code, no AI, ${seconds}`;
}

/** "groq/openai/gpt-oss-120b" becomes "Groq gpt-oss-120b". */
export function modelName(id: string): string {
  if (id.startsWith("bedrock/")) return "Amazon Nova 2 Lite";
  if (id.startsWith("gemini/")) return "Gemini 3.5 Flash-Lite";
  const [provider, ...rest] = id.split("/");
  const model = rest.at(-1) ?? id;
  const names: Record<string, string> = { groq: "Groq", openrouter: "OpenRouter", openai: "OpenAI" };
  return `${names[provider!] ?? provider} ${model}`;
}

/** How a diet filter reads in the trail. "nonveg" means no diet limit, so it is not shown. */
const DIETS: Record<string, string | undefined> = { veg: "veg only", jain: "Jain only", eggetarian: "veg or egg" };

export function describe({ toolName, input = {}, output }: ToolPart): string {
  if (output?.code === "SECOND_YES_NEEDED") return "Checked the total and asked you again";
  if (output && !output.ok) {
    const food = ["ALLERGEN_BLOCKED", "DIET_BLOCKED", "ALLERGEN_UNVERIFIED"].includes(output.code);
    return food ? "Stopped by your diet and allergy rules" : `Stopped: ${output.message}`;
  }
  switch (toolName) {
    case "search_restaurants": {
      const wanted = [
        input.query,
        input.cuisine,
        input.min_spice && "spicy",
        input.max_spice !== undefined && "mild",
        input.max_price && `up to ${rupees(input.max_price)}`,
        input.max_eta_minutes && `within ${input.max_eta_minutes} min`,
        DIETS[input.diet],
        input.avoid_allergens?.length && `no ${input.avoid_allergens.join(" or ")}`,
      ].filter(Boolean);
      // The AI may send "spicy" as a word and as a spice level; say it once.
      const filters = wanted.length ? `: ${[...new Set(wanted)].join(", ")}` : "";
      return output ? `Searched menus and found ${output.total_dishes || "no"} dishes${filters}` : `Searching menus${filters}`;
    }
    case "get_menu":
      return output ? `Read the menu at ${output.restaurant.name}` : "Reading a menu";
    case "add_to_cart":
      if (!output) return "Checking your diet and allergies";
      return output.items.length ? `Checked your limits and updated the cart: ${rupees(output.total)}` : "Emptied your cart";
    case "preview_order":
      return output ? "Checked every dish again and prepared the bill" : "Preparing the bill";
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

/** What to show while a tool is still running. */
export function working(parts: ToolPart[]): string | undefined {
  const running = parts.filter((part) => !part.output).at(-1);
  if (!running) return undefined;
  const words: Record<string, string> = {
    search_restaurants: "Searching menus",
    get_menu: "Reading the menu",
    add_to_cart: "Checking your diet and allergies",
    view_cart: "Looking at your cart",
    preview_order: "Preparing your bill",
    place_order: "Placing your order",
    track_order: "Checking your order",
    cancel_order: "Cancelling",
  };
  return words[running.toolName] ?? "Working";
}

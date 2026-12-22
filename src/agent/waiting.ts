interface Message {
  role: string;
  parts: { type: string; [key: string]: unknown }[];
}
type ToolOutput = { ok: boolean; [key: string]: any };

export type Waiting = { confirmation_id: string; second_code?: string };

/**
 * Looks only at Genie's last reply, as saved in our database. A preview counts
 * if nothing happened after it, so an old preview can never be confirmed by a
 * "yes" that answers a different question. The chat page uses the same rule to
 * decide when to show its yes button.
 */
export function orderWaitingForYes(history: Message[]): Waiting | undefined {
  const last = history.at(-1);
  if (last?.role !== "assistant") return undefined;

  let waiting: Waiting | undefined;
  for (const part of last.parts) {
    const output = part.output as ToolOutput | undefined;
    if (part.type !== "dynamic-tool" || !output) continue;
    if (part.toolName === "preview_order" && output.ok) {
      waiting = { confirmation_id: output.confirmation_id };
    } else if (part.toolName === "place_order" && output.code === "SECOND_YES_NEEDED") {
      const { confirmation_id } = part.input as Waiting;
      waiting = { confirmation_id, second_code: output.details.second_code };
    } else if (part.toolName === "place_order" || part.toolName === "add_to_cart") {
      waiting = undefined;
    }
  }
  return waiting;
}

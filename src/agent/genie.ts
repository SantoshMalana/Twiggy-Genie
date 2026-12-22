import {
  createUIMessageStream, generateId, isStepCount, streamText, toUIMessageStream,
  type LanguageModel, type StepResult, type ToolSet, type UIMessageStreamWriter,
} from "ai";
import { getProfile } from "../services/accounts";
import { loadChat, saveMessage, type ChatMessage } from "../services/chat";
import type { Ctx } from "../services/context";
import { usualDishes } from "../services/orders";
import { settings } from "../settings";
import { instructions } from "./prompt";
import type { Answer, TwiggyTools } from "./tools";
import { asksToTrack, isClearYes, mentionsCancel, quantityEdit, unclearItems } from "./understand";

/** Answers one message and returns the reply as a stream for the chat page. */
export function genie(ctx: Ctx, tools: TwiggyTools, model: LanguageModel, text: string) {
  return createUIMessageStream({
    execute: async ({ writer }) => {
      writer.write({ type: "start" });
      const history = await loadChat(ctx, settings.agent.historyMessages);
      await saveMessage(ctx, { role: "user", parts: [{ type: "text", text }] });
      await new Reply(ctx, tools, model, writer, history).to(text);
      writer.write({ type: "finish" });
    },
    onError: (error) => {
      console.error(error);
      return "Something went wrong on our side. Nothing was ordered.";
    },
    onEnd: async ({ responseMessage }) => {
      await saveMessage(ctx, { role: "assistant", parts: responseMessage.parts as ChatMessage["parts"] });
      await tools.close();
    },
  });
}

class Reply {
  constructor(
    private ctx: Ctx,
    private tools: TwiggyTools,
    private model: LanguageModel,
    private writer: UIMessageStreamWriter,
    private history: ChatMessage[],
  ) {}

  async to(text: string) {
    // Messages where a wrong guess matters are handled by code, without the AI.
    const waiting = orderWaitingForYes(this.history);
    if (waiting && isClearYes(text)) return this.placeOrder(waiting);
    if (asksToTrack(text)) return this.track();

    const cart = await this.tools.call("view_cart");
    const quantity = quantityEdit(text);
    if (quantity) return this.setQuantity(quantity, cart);
    const unclear = unclearItems(text, cart.items.map((item: { name: string }) => item.name));
    if (unclear.length > 0) return this.say(`Which one do you mean: ${unclear.join(" or ")}?`);

    return this.askTheModel(text, cart);
  }

  // ---------- Handled by code ----------

  /**
   * The only place where Genie orders. It needs a preview that was shown in the
   * last reply and a clear yes to it. The AI is never given this tool.
   */
  private async placeOrder(waiting: Waiting) {
    const answer = await this.use("place_order", waiting);
    if (answer.ok) {
      return this.say(
        `Your order is placed! ${list(answer.items)} from ${answer.restaurant.name}, ₹${answer.total}. ` +
          `It should reach ${answer.deliver_to} in about ${answer.quoted_eta_minutes} minutes.`,
      );
    }
    switch (answer.code) {
      case "SECOND_YES_NEEDED":
        return this.say(`Just checking before I order. ${answer.message} Should I still place it?`);
      case "CONFIRMATION_EXPIRED":
      case "CART_CHANGED":
        this.say("That preview is out of date, so here is a fresh one.");
        return this.preview();
      default:
        return this.say(answer.message ?? "I could not place that order.");
    }
  }

  private async preview() {
    const answer = await this.use("preview_order");
    this.say(answer.ok ? askToConfirm(answer) : (answer.message ?? "I could not prepare that order."));
  }

  private async track() {
    const order = await this.use("track_order");
    if (!order.ok) return this.say("You have no orders yet. What are you in the mood for?");
    const status = (order.status as string).toLowerCase().replaceAll("_", " ");
    this.say(`Your order from ${order.restaurant.name} is ${status}.`);
  }

  private async setQuantity(quantity: number, cart: Answer) {
    if (cart.items.length === 0) return this.say(`${capital(quantity)} of what? Your cart is empty.`);
    if (cart.items.length > 1) {
      const names = cart.items.map((item: { name: string }) => item.name);
      return this.say(`Which one should I change to ${quantity}: ${names.join(" or ")}?`);
    }
    const { dish_id } = cart.items[0];
    const answer = await this.use("add_to_cart", { dish_id, quantity, mode: "set" });
    if (!answer.ok) return this.say(answer.message ?? "I could not change that.");
    return this.preview();
  }

  // ---------- Handled by the AI ----------

  private async askTheModel(text: string, cart: Answer) {
    const profile = await getProfile(this.ctx.db, this.ctx.userId);
    const usual = await usualDishes(this.ctx);
    let failed = false;

    const result = streamText({
      model: this.model,
      maxRetries: 0, // our own chain already moves on to the next provider
      instructions: instructions({ now: this.ctx.now, profile, cart, usual, history: this.history }),
      messages: [...this.history.map(asText).filter((m) => m.content), { role: "user", content: text }],
      tools: this.tools.forModel(
        (name) => name !== "place_order" && (name !== "cancel_order" || mentionsCancel(text)),
      ),
      stopWhen: [isStepCount(settings.agent.maxSteps), previewShown],
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      onError: () => {
        failed = true;
      },
    });

    const parts = toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false, sendReasoning: false });
    for await (const part of parts) {
      if (part.type !== "error") this.writer.write(part);
    }
    if (failed) {
      return this.say(
        "Sorry, my AI helpers are busy right now. Nothing was ordered and your cart is safe. Please try again in a few minutes.",
      );
    }

    // The bill and the question always come from code, so every order looks the
    // same and the "yes" that follows can only mean one thing.
    const steps = await result.steps;
    const used = steps.flatMap(resultsOf);
    const lastChange = used.findLastIndex(({ name, answer }) => name === "add_to_cart" && answer.ok);
    const lastPreview = used.findLastIndex(({ name, answer }) => name === "preview_order" && answer.ok);
    if (lastPreview > lastChange) return this.say(askToConfirm(used[lastPreview]!.answer));
    if (lastChange >= 0 && used[lastChange]!.answer.items.length > 0) return this.preview();
    if (!steps.some((step) => step.text.trim())) {
      this.say("Sorry, I did not get that. Tell me a dish, a cuisine or a budget, and I will find something.");
    }
  }

  // ---------- Writing to the chat ----------

  private say(text: string) {
    const id = generateId();
    this.writer.write({ type: "text-start", id });
    this.writer.write({ type: "text-delta", id, delta: text });
    this.writer.write({ type: "text-end", id });
  }

  /** Calls a tool and shows it in the chat exactly like a call made by the AI. */
  private async use(toolName: string, input: object = {}): Promise<Answer> {
    const toolCallId = generateId();
    this.writer.write({ type: "tool-input-available", toolCallId, toolName, input, dynamic: true });
    const output = await this.tools.call(toolName, input);
    this.writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
    return output;
  }
}

// ---------- What is waiting for a yes ----------

type Waiting = { confirmation_id: string; second_code?: string };

/**
 * Looks only at Genie's last reply, as saved in our database. A preview counts
 * if nothing happened after it, so an old preview can never be confirmed by a
 * "yes" that answers a different question.
 */
export function orderWaitingForYes(history: ChatMessage[]): Waiting | undefined {
  const last = history.at(-1);
  if (last?.role !== "assistant") return undefined;

  let waiting: Waiting | undefined;
  for (const part of last.parts) {
    const output = part.output as Answer | undefined;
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

function previewShown({ steps }: { steps: StepResult<ToolSet>[] }): boolean {
  return resultsOf(steps.at(-1)!).at(-1)?.name === "preview_order" && resultsOf(steps.at(-1)!).at(-1)!.answer.ok;
}

function resultsOf(step: StepResult<ToolSet>): { name: string; answer: Answer }[] {
  return step.toolResults.map((result) => ({ name: result.toolName, answer: result.output as Answer }));
}

// ---------- Words ----------

function askToConfirm(preview: Answer): string {
  const again = preview.needs_second_yes.length > 0 ? ` ${preview.needs_second_yes.join(" ")}` : "";
  return (
    `${list(preview.items)} from ${preview.restaurant.name}: ₹${preview.total}, ` +
    `in about ${preview.eta_minutes} minutes.${again} Shall I place this order?`
  );
}

function list(items: { name: string; quantity: number }[]): string {
  return items.map((item) => `${item.quantity} x ${item.name}`).join(", ");
}

function capital(quantity: number): string {
  return ["", "One", "Two", "Three", "Four", "Five"][quantity] ?? String(quantity);
}

/** Older messages are sent as plain text. The live cart above replaces old tool results. */
function asText(message: ChatMessage): { role: "user" | "assistant"; content: string } {
  const text = message.parts.filter((part) => part.type === "text").map((part) => part.text as string);
  return { role: message.role, content: text.join("\n") };
}

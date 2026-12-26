import {
  createUIMessageStream, generateId, isStepCount, streamText, toUIMessageStream,
  type LanguageModel, type ModelMessage, type StepResult, type ToolSet, type UIMessageChunk, type UIMessageStreamWriter,
} from "ai";
import { rupees } from "../domain/money";
import { getProfile } from "../services/accounts";
import { aiLimitReached, loadChat, saveMessage, type ChatMessage } from "../services/chat";
import type { Ctx } from "../services/context";
import { usualDishes } from "../services/orders";
import { settings } from "../settings";
import { restProvider } from "./models";
import { instructions } from "./prompt";
import type { Answer, TwiggyTools } from "./tools";
import {
  asksForBill, asksForUsual, asksToTrack, isClearYes, mentionsCancel, quantityAsked, quantityEdit, saysWhatToGet,
  asksToSwap, limitsOnly, unclearItems, wantsMilder, type LimitSearch,
} from "./understand";
import { orderWaitingForYes, type Waiting } from "./waiting";

/** Answers one message and returns the reply as a stream for the chat page. */
export function genie(ctx: Ctx, tools: TwiggyTools, model: LanguageModel, text: string) {
  return createUIMessageStream({
    execute: async ({ writer }) => {
      const started = Date.now();
      writer.write({ type: "start" });
      const history = await loadChat(ctx, settings.agent.historyMessages);
      await saveMessage(ctx, { role: "user", parts: [{ type: "text", text }] });
      await new Reply(ctx, tools, model, writer, history).to(text);
      // How long the reply took, shown on the page next to who answered it.
      writer.write({ type: "finish", messageMetadata: { ms: Date.now() - started } });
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
    if (asksForBill(text)) return this.preview();
    if (asksForUsual(text)) return this.orderUsual(text);

    const cart = await this.tools.call("view_cart");
    const quantity = quantityEdit(text);
    // With an empty cart, "make it two" can only mean a dish Genie just showed, and the AI can see which.
    if (quantity && (cart.items.length > 0 || !showedDishes(this.history))) return this.setQuantity(quantity, cart);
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
        `Your order is placed! ${list(answer.items)} from ${answer.restaurant.name}, ${rupees(answer.total)}. ` +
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

  /** "Your usual" is the dish ordered most often. Code adds it, so the AI cannot pick a different one. */
  private async orderUsual(text: string) {
    const [usual] = await usualDishes(this.ctx, 1);
    if (!usual) return this.say("You have no usual yet. Order something once and I will remember it.");
    const answer = await this.use("add_to_cart", { dish_id: usual.dish_id, quantity: quantityAsked(text) ?? 1 });
    if (!answer.ok) return this.say(answer.message ?? "I could not add your usual.");
    return this.preview();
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
    const limit = await aiLimitReached(this.ctx);
    if (limit) {
      return this.say(
        (limit === "user"
          ? `You have used your ${settings.agent.messagesPerDay} AI messages for today. `
          : "Genie's AI has answered as many messages as it can today, across everyone, to keep this demo free. ") +
          "You can still pick dishes from Browse, and I can still place and track your order.",
      );
    }
    const profile = await getProfile(this.ctx.db, this.ctx.userId);
    const usual = await usualDishes(this.ctx);
    const rules = instructions({ now: this.ctx.now, profile, cart, usual, history: this.history, asked: quantityAsked(text) ?? quantityEdit(text) });
    const messages: ModelMessage[] = [...this.history.map(asText).filter((m) => m.content), { role: "user", content: text }];

    let attempt = await this.run(rules, messages, text, true);
    // A provider that failed after it began writing, but before any tool ran, changed
    // nothing, so one more try goes to the next provider (the failed one now rests).
    // Run 9, D02: Groq wrote a sentence, then sent a broken tool call.
    if (attempt.failed && !attempt.ranTool) attempt = await this.run(rules, messages, text, false);
    let steps = attempt.steps;
    // A question from the retry, kept back until code knows whether it can
    // answer the message itself. Said only if it cannot.
    let unsaid: UIMessageChunk[] = [];
    if (attempt.held) {
      // A message that says what to get is acted on, not asked about. If the AI
      // asked a question without even searching, the question is dropped and the
      // AI gets one more try with a firmer rule. Live failure D23.
      if (!attempt.failed && saysWhatToGet(text) && asksInsteadOfActing(finalText(steps))) {
        attempt = await this.run(`${rules}\n\n${ACT_NOW}`, messages, text, true);
        steps = [...steps, ...attempt.steps];
        unsaid = attempt.held ?? [];
      } else {
        for (const part of attempt.held) this.writer.write(part);
      }
    }
    if (attempt.failed) {
      return this.say(
        "Sorry, my AI helpers are busy right now. Nothing was ordered and your cart is safe. " +
          "Pick a dish from Browse, or try again in a few minutes.",
      );
    }

    // The bill and the question always come from code, so every order looks the
    // same and the "yes" that follows can only mean one thing.
    this.writer.write({
      type: "message-metadata",
      messageMetadata: {
        llm: steps.map((step) => ({
          model: step.response.modelId,
          input: step.usage.inputTokens ?? 0,
          output: step.usage.outputTokens ?? 0,
        })),
      },
    });
    const used = steps.flatMap(resultsOf);
    const lastChange = used.findLastIndex(({ name, answer }) => name === "add_to_cart" && answer.ok);
    const lastPreview = used.findLastIndex(({ name, answer }) => name === "preview_order" && answer.ok);
    if (lastPreview > lastChange) return this.say(askToConfirm(used[lastPreview]!.answer));
    if (lastChange >= 0 && used[lastChange]!.answer.items.length > 0) return this.preview();
    // The AI found dishes and asked "should I add it?" although the message said
    // what to get. Code adds the dish the AI named and shows the bill, which still
    // waits for a yes. Live failures D09 and D13.
    const named = lastChange < 0 && saysWhatToGet(text) ? dishOffered(steps, OFFERS_TO_ADD) : undefined;
    if (named) return this.addOffered(named, text);
    // The same for a swap: the AI found the replacement and asked "shall I swap to
    // this?". With one dish in the cart it is clear what goes out, so code swaps it
    // and shows the bill. The brief's own example, run 10, O25.
    const only = cart.items?.length === 1 ? (cart.items[0].dish_id as string) : undefined;
    const swapIn = lastChange < 0 && only && asksToSwap(text) ? dishOffered(steps, OFFERS_TO_SWAP, SWAP_DECLINED) : undefined;
    if (swapIn && only && swapIn !== only) return this.swapOffered(swapIn, only, text);
    // The AI searched with the message's hints, then asked anyway ("anything
    // specific you'd like?") without naming a dish. The message already said what
    // to get, so code takes the first dish of that search, which is sorted best
    // first, and shows the bill. The bill still waits for a yes.
    // Live failures D37 (run 13) and D30 (run 14), "jain food, gluten free".
    const best =
      lastChange < 0 && saysWhatToGet(text) && !asksToSwap(text) && asksInsteadOfActing(finalText(steps)) ? firstFound(steps) : undefined;
    if (best) return this.addOffered(best, text, PICKED);
    // The message asked for food only by its limits ("jain food, gluten free") and
    // the AI still asked what to get, sometimes twice, without a search code could
    // use. Code searches with those limits itself and adds the best dish; the
    // bill still waits for a yes. On 26 Dec, Groq's gpt-oss-120b asked "What would
    // you like to order?" two times out of three on the live link.
    const wanted =
      lastChange < 0 && saysWhatToGet(text) && !asksToSwap(text) && asksInsteadOfActing(finalText(steps)) ? limitsOnly(text) : undefined;
    if (wanted && (await this.searchAndAdd(wanted, text, unsaid))) return;
    for (const part of unsaid) this.writer.write(part);
    // The AI offered to place an order but showed no bill. A "yes" must always
    // answer a bill, so code shows the cart's bill now.
    const offered = OFFERS_TO_ORDER.test(finalText(steps));
    if (lastChange < 0 && offered && cart.items?.length > 0) return this.preview();
    if (!attempt.steps.some((step) => step.text.trim())) {
      this.say("Sorry, I did not get that. Tell me a dish, a cuisine or a budget, and I will find something.");
    }
  }

  /**
   * Streams one AI answer into the chat. With hold, a reply that calls no tool is
   * kept back until it is finished, so code can check it before anyone sees it.
   * A reply with a tool goes out live, as soon as the first tool starts.
   */
  private async run(rules: string, messages: ModelMessage[], text: string, hold: boolean) {
    let failed = false;
    const result = streamText({
      model: this.model,
      maxRetries: 0, // our own chain already moves on to the next provider
      instructions: rules,
      messages,
      tools: this.tools.forModel(
        (name) => name !== "place_order" && (name !== "cancel_order" || mentionsCancel(text)),
        // "Swap it for something less spicy": code makes the swap prove it is
        // milder, so the AI cannot swap in a dish just as hot. Live failure O25.
        (name, input) => (name === "add_to_cart" && "replace_dish_id" in input && wantsMilder(text) ? { ...input, milder: true } : input),
      ),
      stopWhen: [isStepCount(settings.agent.maxSteps), previewShown],
      providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      onError: () => {
        failed = true;
      },
    });

    let held: UIMessageChunk[] | null = hold ? [] : null;
    let ranTool = false;
    const parts = toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false, sendReasoning: false });
    for await (const part of parts) {
      if (part.type === "error") continue;
      if (part.type === "tool-output-available" || part.type === "tool-output-error") ranTool = true;
      if (held && part.type.startsWith("tool-")) {
        for (const kept of held) this.writer.write(kept);
        held = null;
      }
      if (held) held.push(part);
      else this.writer.write(part);
    }
    if (failed) {
      for (const kept of held ?? []) this.writer.write(kept);
      return { failed, ranTool, held: null, steps: [] as StepResult<ToolSet>[] };
    }
    const steps = await result.steps;
    // A reply that stops mid-sentence is broken even when the provider ended its
    // stream normally. Held back, it is dropped unseen and the next provider
    // answers instead. Run 16, D30: Qwen stopped after "I already have your J".
    if (held && !ranTool && cutOff(finalText(steps))) {
      const name = steps.at(-1)?.response.modelId;
      if (name) restProvider(name);
      return { failed: true, ranTool, held: null, steps: [] as StepResult<ToolSet>[] };
    }
    return { failed, ranTool, held, steps };
  }

  private async swapOffered(dishId: string, out: string, text: string) {
    const answer = await this.use("add_to_cart", {
      dish_id: dishId,
      replace_dish_id: out,
      ...(wantsMilder(text) && { milder: true }),
    });
    if (!answer.ok) return this.say(answer.message ?? "I could not swap that.");
    this.say("I have swapped it so you can see the bill. Ask for something else to change it.");
    return this.preview();
  }

  /** Searches with the message's own limits and adds the best dish. False if nothing fits. */
  private async searchAndAdd(input: LimitSearch, text: string, unsaid: UIMessageChunk[]): Promise<boolean> {
    const found = await this.use("search_restaurants", input);
    const places = found.ok ? ((found.restaurants ?? []) as { dishes: { dish_id: string }[] }[]) : [];
    const dish = places[0]?.dishes[0]?.dish_id;
    if (!dish) return false;
    unsaid.length = 0; // code has an answer, so the AI's question is dropped
    await this.addOffered(dish, text, PICKED);
    return true;
  }

  private async addOffered(dishId: string, text: string, note = ADDED) {
    const answer = await this.use("add_to_cart", { dish_id: dishId, quantity: quantityAsked(text) ?? 1 });
    if (!answer.ok) return this.say(answer.message ?? "I could not add that.");
    this.say(note);
    return this.preview();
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

// ---------- Reading the steps ----------

/** "Shall I place this order?", "Should I confirm the order?" and the like. */
const OFFERS_TO_ORDER = /\b(place|confirm|go ahead with)\b[^.?!]{0,30}\border\b|\bshall i (place|order)\b/i;

/** "Should I add it?", "Would you like me to add one of these?", "Which would you like to start with?" (run 8, D16) */
const OFFERS_TO_ADD =
  /\b(should|shall|can|may) i add\b|\b(would|do) you (like|want) (me )?to (add|order|have)\b|\bwant me to add\b|\bwhich (one|of these|dish)\b|\b(which|what) (would|do) you (like|want)\b|\badd kar(na|u|un|oon|doon|dein|de)\b|\bkaun ?sa\b|\bchahenge\b/i;

/** For a swap, "instead" is how the offer is said, so only real declines count. */
const SWAP_DECLINED = /\b(however|unfortunately|sorry|can['’]t|cannot|not available|isn['’]t available|no longer|but)\b/i;

/** "Shall I swap to this?", "Would you like me to replace it?" (run 10, O25) */
const OFFERS_TO_SWAP =
  /\b(should|shall|can|may) i (swap|replace|switch|change)\b|\b(would|do) you (like|want) (me )?to (swap|replace|switch)\b|\bswap (it|to|for)\b|\bbadal (doon|du|de)\b/i;

/** When the AI offers something other than what was asked for, its question is the right answer. */
const OFFERS_ALTERNATIVE =
  /\b(instead|alternatives?|however|unfortunately|sorry|can['’]t|cannot|not available|isn['’]t available|no longer|but)\b/i;

const ADDED = "I have put it in your cart so you can see the bill. Ask for something else to change it.";
/** Said when code chose the dish, so it reads well even after a question the AI asked. */
const PICKED = "I picked the best match for you, so you can see the bill. Ask for something else to change it.";

const ACT_NOW =
  "The user's message already says what they want. Do not ask a question. Call search_restaurants with the hints " +
  "in the message, choose the best match yourself, add it with add_to_cart, then call preview_order. " +
  "If nothing fits, say so in one short sentence and add nothing.";

/**
 * True for a reply that ends in the middle of a word or sentence. Every one of
 * 1,646 eval replies up to run 16 ended in punctuation, a bracket, a number, an
 * emoji or markdown, except the one broken reply this catches.
 */
function cutOff(reply: string): boolean {
  return reply.length > 0 && !/[.?!…:;)\]}*_`"'”’।॥\d]$|\p{Extended_Pictographic}$/u.test(reply);
}

function finalText(steps: StepResult<ToolSet>[]): string {
  return steps.at(-1)?.text.trim() ?? "";
}

/**
 * A question such as "Anything specific you'd like?". Not an offer of something
 * else, and not "shall I place this order?", which code answers with the bill.
 */
function asksInsteadOfActing(reply: string): boolean {
  return reply.includes("?") && !OFFERS_ALTERNATIVE.test(reply) && !OFFERS_TO_ORDER.test(reply);
}

/**
 * The dish the AI named in "should I add X?", taken from this turn's search or
 * menu results. Undefined if a lookup came back empty, because then the AI is
 * offering something other than what was asked for.
 */
function dishOffered(steps: StepResult<ToolSet>[], offers: RegExp, declined = OFFERS_ALTERNATIVE): string | undefined {
  const reply = finalText(steps);
  if (!offers.test(reply) || declined.test(reply)) return undefined;
  const lookups = steps.flatMap(resultsOf).filter(({ name }) => name === "search_restaurants" || name === "get_menu");
  if (lookups.length === 0) return undefined;
  if (lookups.some(({ answer }) => !answer.ok || (answer.restaurants ?? answer.dishes ?? []).length === 0)) return undefined;

  const candidates = lookups.flatMap(({ name, answer }) =>
    name === "get_menu"
      ? (answer.dishes as { dish_id: string; name: string }[]).map((dish) => ({ ...dish, restaurant: answer.restaurant.name as string }))
      : (answer.restaurants as { name: string; dishes: { dish_id: string; name: string }[] }[]).flatMap((place) =>
          place.dishes.map((dish) => ({ ...dish, restaurant: place.name })),
        ),
  );
  const said = plain(reply);
  const found = candidates
    .map((dish, order) => ({ dish, order, at: said.indexOf(plain(dish.name)), here: said.includes(plain(dish.restaurant)) }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at || b.dish.name.length - a.dish.name.length || Number(b.here) - Number(a.here) || a.order - b.order);
  return found[0]?.dish.dish_id;
}

/**
 * The best dish of this turn's last search: search sorts best first and only
 * returns dishes the user's limits allow. Undefined after a menu lookup (the user
 * named a restaurant) or when any search failed or came back empty, because then
 * a question may be the right answer.
 */
function firstFound(steps: StepResult<ToolSet>[]): string | undefined {
  const lookups = steps.flatMap(resultsOf).filter(({ name }) => name === "search_restaurants" || name === "get_menu");
  if (lookups.length === 0 || lookups.some(({ name }) => name === "get_menu")) return undefined;
  if (lookups.some(({ answer }) => !answer.ok || (answer.restaurants ?? []).length === 0)) return undefined;
  const places = lookups.at(-1)!.answer.restaurants as { dishes: { dish_id: string }[] }[];
  return places[0]?.dishes[0]?.dish_id;
}

function plain(text: string): string {
  return ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

function previewShown({ steps }: { steps: StepResult<ToolSet>[] }): boolean {
  return resultsOf(steps.at(-1)!).at(-1)?.name === "preview_order" && resultsOf(steps.at(-1)!).at(-1)!.answer.ok;
}

function resultsOf(step: StepResult<ToolSet>): { name: string; answer: Answer }[] {
  return step.toolResults.map((result) => ({ name: result.toolName, answer: result.output as Answer }));
}

// ---------- Words ----------

function askToConfirm(preview: Answer): string {
  const over = preview.over_budget
    ? ` That is ${rupees(preview.total - preview.budget)} over your ${rupees(preview.budget)} budget.`
    : "";
  const again = preview.needs_second_yes.length > 0 ? ` ${preview.needs_second_yes.join(" ")}` : "";
  return (
    `${list(preview.items)} from ${preview.restaurant.name}: ${rupees(preview.total)}, ` +
    `in about ${preview.eta_minutes} minutes.${over}${again} Shall I place this order?`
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

/** Did Genie's last reply show dishes from a search or a menu? */
function showedDishes(history: ChatMessage[]): boolean {
  const last = history.filter((message) => message.role === "assistant").at(-1);
  return !!last?.parts.some(
    (part) =>
      part.type === "dynamic-tool" &&
      (part.toolName === "search_restaurants" || part.toolName === "get_menu") &&
      (part.output as Answer | undefined)?.ok === true,
  );
}

import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { logEvent } from "../log";
import { settings } from "../settings";

export interface Candidate {
  name: string;
  model: LanguageModelV4;
}

/** Thrown when every provider failed or is resting. Genie then says so politely. */
export class NoModelAvailable extends Error {}

// Remembered between requests on the same server. Name -> time it may be used again.
const resting = new Map<string, number>();

/**
 * Rests a provider whose reply came back broken although its stream ended
 * normally, such as a reply that stops mid-sentence (run 16, D30). The next
 * try then goes to the next provider in the chain.
 */
export function restProvider(name: string, ms: number = settings.agent.restMs) {
  resting.set(name, Date.now() + ms);
  logEvent({ kind: "llm", name, result: "CUT_OFF", ms: 0 });
}

/**
 * Looks like one model to the AI SDK, but tries several providers in order.
 *
 * The SDK asks for a new stream before every step of a reply. So a switch can
 * only happen between steps, and a tool call that already finished is never
 * repeated: its result is simply passed on to the next provider.
 */
export function chainedModel(
  candidates: Candidate[],
  options: { timeoutMs: number; restMs: number; rateLimitedRestMs?: number; resting?: Map<string, number> } = {
    timeoutMs: settings.agent.firstWordTimeoutMs,
    restMs: settings.agent.restMs,
    rateLimitedRestMs: settings.agent.rateLimitedRestMs,
  },
): LanguageModelV4 {
  const rests = options.resting ?? resting;
  return {
    specificationVersion: "v4",
    provider: "twiggy",
    modelId: "chain",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error("Genie always streams its replies")),

    async doStream(call) {
      for (const { name, model } of candidates) {
        if ((rests.get(name) ?? 0) > Date.now()) continue;
        const started = Date.now();
        const log = (result: string, extra = {}) =>
          logEvent({ kind: "llm", name, result, ms: Date.now() - started, ...extra });
        const fail = (error: unknown) => {
          const reason = errorName(error);
          const rest = reason === "HTTP_429" ? (options.rateLimitedRestMs ?? options.restMs) : options.restMs;
          rests.set(name, Date.now() + rest);
          log(reason);
        };
        try {
          // A provider that breaks halfway through a reply rests too, so a retry goes elsewhere (run 9).
          return await startStream(name, model, call, options.timeoutMs, log, fail);
        } catch (error) {
          if (call.abortSignal?.aborted) throw error; // the user left, so stop
          fail(error);
        }
      }
      throw new NoModelAvailable("Every AI provider failed or is resting");
    },
  };
}

type CallOptions = Parameters<LanguageModelV4["doStream"]>[0];
type StreamResult = Awaited<ReturnType<LanguageModelV4["doStream"]>>;

/** Parts that come before an answer. Reasoning is one: a model can reason and then say nothing (24 Dec). */
const NOT_YET = new Set(["stream-start", "response-metadata", "raw", "ping", "reasoning-start", "reasoning-delta", "reasoning-end"]);

/** Waits for the first real word or tool call. Until then, nothing has been shown and we may switch. */
async function startStream(
  name: string,
  model: LanguageModelV4,
  call: CallOptions,
  timeoutMs: number,
  log: (result: string, extra?: object) => void,
  fail: (error: unknown) => void,
): Promise<StreamResult> {
  const timeout = new AbortController();
  const signals = [timeout.signal, ...(call.abortSignal ? [call.abortSignal] : [])];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("No answer in time", "TimeoutError");
      timeout.abort(error);
      reject(error);
    }, timeoutMs);
  });

  const begin = async () => {
    const result = await model.doStream({ ...call, abortSignal: AbortSignal.any(signals) });
    const reader = result.stream.getReader();
    const held: LanguageModelV4StreamPart[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      // Finished without a word or a tool call: the next provider gets the turn.
      if (done || value.type === "finish") throw new Error("Empty answer");
      if (value.type === "error") throw value.error;
      held.push(value);
      if (!NOT_YET.has(value.type)) break;
    }
    // Says which provider answered, so the evals can report it and work out the cost.
    held.splice(held.length - 1, 0, { type: "response-metadata", modelId: name });
    return { result, reader, held };
  };

  try {
    const { result, reader, held } = await Promise.race([begin(), tooSlow]);
    let broke = false;
    const note = (part: LanguageModelV4StreamPart) => {
      if (part.type === "error" && !broke) {
        broke = true;
        fail(part.error);
      }
      if (part.type !== "finish" || broke) return;
      log("OK", {
        tokens_in: part.usage.inputTokens.total ?? 0,
        tokens_out: part.usage.outputTokens.total ?? 0,
      });
    };
    held.forEach(note);
    const stream = new ReadableStream<LanguageModelV4StreamPart>({
      start: (controller) => held.forEach((part) => controller.enqueue(part)),
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) return controller.close();
        note(value);
        controller.enqueue(value);
      },
      cancel: (reason) => reader.cancel(reason),
    });
    return { ...result, stream };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What each OpenAI-style provider needs changed in a request.
 * - OpenAI's newer models refuse tools in Chat Completions while reasoning is on
 *   ("function tools conflict with the default reasoning_effort").
 * - Groq returns its models' reasoning, but rejects it with HTTP 400 when it is sent
 *   back as `reasoning_content` on the next step, after a tool result. Seen on 24 Dec:
 *   every Groq model failed the second step, so Nova answered almost everything.
 */
export function adjustBody(provider: string, body: Record<string, unknown>): Record<string, unknown> {
  if (provider === "openai") return { ...body, reasoning_effort: "none" };
  if (provider === "groq" && Array.isArray(body.messages)) {
    return { ...body, messages: body.messages.map(({ reasoning_content: _, ...message }) => message) };
  }
  return body;
}

export function errorName(error: unknown): string {
  const status = (error as { statusCode?: number })?.statusCode;
  if (status) return `HTTP_${status}`;
  return error instanceof Error ? error.name : "ERROR";
}

// ---------- The real providers ----------

export const KEYS = {
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  bedrock: "AWS_BEARER_TOKEN_BEDROCK",
  openrouter: "OPENROUTER_API_KEY",
  openai: "OPENAI_API_KEY",
} as const;

const COMPATIBLE_URLS = {
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
} as const;

/** The providers that have a key. Set GENIE_MODEL to use only one, which the evals do. */
export function configuredModels(env: Record<string, string | undefined> = process.env): Candidate[] {
  return settings.agent.models
    .filter(({ provider, model }) => env[KEYS[provider]] && (!env.GENIE_MODEL || env.GENIE_MODEL === model))
    .map(({ provider, model }) => {
      const apiKey = env[KEYS[provider]]!;
      const create =
        provider === "gemini"
          ? createGoogle({ apiKey })
          : provider === "bedrock"
            ? createAmazonBedrock({ apiKey, region: env.AWS_REGION || "us-east-1" }) // the key works only in its own region
            : createOpenAICompatible({
                name: provider,
                apiKey,
                baseURL: COMPATIBLE_URLS[provider],
                includeUsage: true,
                transformRequestBody: (body) => adjustBody(provider, body),
              });
      return { name: `${provider}/${model}`, model: create(model) as LanguageModelV4 };
    });
}

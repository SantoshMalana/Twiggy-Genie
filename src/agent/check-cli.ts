import { generateText, isStepCount, tool } from "ai";
import { z } from "zod";
import { configuredModels, errorName, KEYS } from "./models";

// Run with "npm run ai:check". Asks every configured model one small question
// that needs a tool, then sends the tool's result back for an answer, because
// Genie's turns always go on after a tool. A check of the first call alone missed
// that every Groq model failed the second step (24 Dec).

const MEANING: Record<string, string> = {
  HTTP_400: "the provider did not accept the key or the request",
  HTTP_401: "the key is wrong",
  HTTP_402: "the account has no credit",
  HTTP_403: "the key may not use this model",
  HTTP_404: "this model does not exist for this key",
  HTTP_429: "the key works, but its limit is reached for now",
  TimeoutError: "no answer in 30 seconds",
};

for (const [provider, name] of Object.entries(KEYS)) {
  const key = process.env[name]?.trim();
  if (!key) console.log(`-   ${provider}: ${name} is empty, so it is skipped`);
  else if (/[\s,;]/.test(key)) console.log(`!   ${provider}: ${name} must hold exactly one key`);
}

const search = tool({
  description: "Searches dishes",
  inputSchema: z.object({ query: z.string() }),
  execute: async () => ({ dishes: [{ name: "Masala Dosa", price: 120 }] }),
});

let working = 0;
for (const { name, model } of configuredModels()) {
  const started = Date.now();
  let steps = 0;
  try {
    const result = await generateText({
      model,
      tools: { search },
      prompt: "Use the search tool to find a dosa, then tell me its price.",
      stopWhen: isStepCount(2),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000),
      onStepFinish: () => void steps++,
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const usedTool = result.steps.some((step) => step.toolCalls.length > 0);
    if (usedTool && steps >= 2) working++;
    console.log(
      !usedTool ? `!   ${name}: answered, but did not use the tool`
      : steps < 2 ? `!   ${name}: used the tool, but gave no answer after its result`
      : `OK  ${name}: tool and answer after it, ${seconds} s`,
    );
  } catch (error) {
    const code = errorName(error);
    const when = steps === 1 ? "the first call worked, but the call after the tool result failed: " : "";
    console.log(`!   ${name}: ${when}${MEANING[code] ?? "could not be reached"} (${code})`);
    console.log(`    The provider said: ${providerMessage(error)}`);
  }
}
console.log(working > 0 ? `\nGenie can use ${working} model(s).` : "\nGenie has no working model yet.");

/** The provider's own reason, with anything that looks like a key hidden. */
function providerMessage(error: unknown): string {
  const body = (error as { responseBody?: string })?.responseBody;
  let text = error instanceof Error ? error.message : String(error);
  try {
    text = JSON.parse(body ?? "").error?.message ?? text;
  } catch {}
  return text.replace(/(AIza|AQ\.|gsk_|sk-)[\w.-]+/g, "[key hidden]").slice(0, 300);
}

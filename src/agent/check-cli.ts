import { generateText, tool } from "ai";
import { z } from "zod";
import { configuredModels, errorName, KEYS } from "./models";

// Run with "npm run ai:check". Asks every configured model one small question
// that needs a tool, because a model that cannot call tools is no use to Genie.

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
});

let working = 0;
for (const { name, model } of configuredModels()) {
  const started = Date.now();
  try {
    const { toolCalls } = await generateText({
      model,
      tools: { search },
      prompt: "Use the search tool to find a dosa.",
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30_000),
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (toolCalls.length > 0) working++;
    console.log(toolCalls.length > 0 ? `OK  ${name}: ${seconds} s` : `!   ${name}: answered, but did not use the tool`);
  } catch (error) {
    const code = errorName(error);
    console.log(`!   ${name}: ${MEANING[code] ?? "could not be reached"} (${code})`);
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

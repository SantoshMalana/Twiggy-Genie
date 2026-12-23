/**
 * List prices in US dollars per million tokens, checked on 23 Dec 2026.
 * Groq: console.groq.com/docs/models. Gemini and Bedrock: their pricing pages.
 * Free tiers make most of it cost nothing; Bedrock is paid from AWS credits.
 */
const PRICES: Record<string, { input: number; output: number; paid: boolean }> = {
  "gemini/gemini-3.5-flash-lite": { input: 0.3, output: 2.5, paid: false },
  "groq/openai/gpt-oss-120b": { input: 0.33, output: 0.71, paid: false },
  "groq/qwen/qwen3.8-27b": { input: 0.8, output: 4.0, paid: false },
  "groq/openai/gpt-oss-20b": { input: 0.17, output: 0.36, paid: false },
  "bedrock/global.amazon.nova-2-lite-v1:0": { input: 0.3, output: 2.5, paid: true },
};

export function costOf(steps: { model: string; input: number; output: number }[]) {
  let listUsd = 0;
  let paidUsd = 0;
  for (const step of steps) {
    const price = PRICES[step.model] ?? { input: 1, output: 4, paid: true }; // unknown: count it, and high
    const usd = (step.input * price.input + step.output * price.output) / 1_000_000;
    listUsd += usd;
    if (price.paid) paidUsd += usd;
  }
  return { listUsd, paidUsd };
}

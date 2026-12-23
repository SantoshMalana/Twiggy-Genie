import { describe, expect, test } from "vitest";
import { configuredModels } from "../src/agent/models";

const ask = {
  prompt: [{ role: "user", content: [{ type: "text", text: "something spicy" }] }],
  tools: [{ type: "function", name: "view_cart", description: "Shows the cart", inputSchema: { type: "object", properties: {} } }],
};

/** The request a provider would send, built without a network call. */
async function requestBody(env: Record<string, string>) {
  const [first] = configuredModels(env);
  const { body } = await (first!.model as any).prepareRequest(ask);
  return body as Record<string, unknown>;
}

describe("provider requests", () => {
  test("OpenAI gets reasoning_effort 'none', because its newer models refuse tools otherwise (ai:check, 24 Dec)", async () => {
    const body = await requestBody({ OPENAI_API_KEY: "test" });
    expect(body.reasoning_effort).toBe("none");
    expect(body.tools).toHaveLength(1);
  });

  test("Groq requests are left as they were", async () => {
    expect(await requestBody({ GROQ_API_KEY: "test" })).not.toHaveProperty("reasoning_effort");
  });
});

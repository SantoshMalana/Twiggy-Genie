import { describe, expect, test } from "vitest";
import { configuredModels } from "../src/agent/models";

const ask = {
  prompt: [{ role: "user", content: [{ type: "text", text: "something spicy" }] }],
  tools: [{ type: "function", name: "view_cart", description: "Shows the cart", inputSchema: { type: "object", properties: {} } }],
};

/** The step after a tool call: the AI's reasoning and call, then the tool's result. */
const afterTool = {
  ...ask,
  prompt: [
    ask.prompt[0],
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "I should look at the cart." },
        { type: "tool-call", toolCallId: "c1", toolName: "view_cart", input: {} },
      ],
    },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "view_cart", output: { type: "json", value: { ok: true } } }] },
  ],
};

/** The request a provider would send, built without a network call. */
async function requestBody(env: Record<string, string>, call: object = ask) {
  const [first] = configuredModels(env);
  const { body } = await (first!.model as any).prepareRequest(call);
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

  test("after a tool call, Groq is not sent the AI's reasoning back, which it refuses with HTTP 400 (24 Dec)", async () => {
    const messages = (await requestBody({ GROQ_API_KEY: "test" }, afterTool)).messages as Record<string, unknown>[];
    expect(messages).toHaveLength(3);
    expect(messages[1]).toMatchObject({ role: "assistant", tool_calls: [{ id: "c1" }] });
    for (const message of messages) expect(message).not.toHaveProperty("reasoning_content");
    expect(messages[2]).toMatchObject({ role: "tool", tool_call_id: "c1" });
  });
});

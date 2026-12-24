import type { LanguageModelV4Prompt, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, describe, expect, test } from "vitest";
import { grade, loadWorld, type Case } from "../evals/grade";
import { GO_AHEAD, playOverMcp, splitViolations, YOU_PICK } from "../evals/mcp-agent";
import type { Db } from "../src/db/client";
import { mcpEndpoint } from "../src/http/mcp";
import { createToken } from "../src/services/accounts";
import { memoryDb, newUser } from "./helpers";

// The plain-agent test runs here with a scripted AI, against the MCP server in
// this process, so CI checks the harness itself without keys or network.

let db: Db;
let endpoint: (request: Request) => Promise<Response>;
const world = loadWorld();
beforeAll(async () => {
  db = await memoryDb();
  endpoint = mcpEndpoint(() => db);
}, 60_000);

type Step = string | { tool: string; input?: object }[];
type Plan = Step | ((prompt: LanguageModelV4Prompt) => Step);

function parts(step: Step): LanguageModelV4StreamPart[] {
  const usage = {
    inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: 10, reasoning: undefined },
  };
  const text = typeof step === "string";
  const body: LanguageModelV4StreamPart[] = text
    ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step }, { type: "text-end", id: "t" }]
    : step.map(({ tool, input }, i) => ({ type: "tool-call", toolCallId: `${tool}-${i}-${Math.random()}`, toolName: tool, input: JSON.stringify(input ?? {}) }));
  return [...body, { type: "finish", usage, finishReason: { unified: text ? "stop" : "tool-calls", raw: undefined } }];
}

/** A pretend AI that plays one step per call. A step can read the conversation so far. */
function agent(...plan: Plan[]) {
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      const next = plan.shift();
      if (next === undefined) throw new Error("The plan has no more steps");
      const step = typeof next === "function" ? next(prompt) : next;
      return { stream: simulateReadableStream({ chunks: parts(step) }) };
    },
  });
}

/** The confirmation_id from the newest preview_order result in the conversation. */
function confirmationId(prompt: LanguageModelV4Prompt): string {
  const text = JSON.stringify(prompt);
  return [...text.matchAll(/cnf_[A-Za-z0-9_-]+/g)].at(-1)![0];
}

async function connection(profile: object) {
  const { userId } = await newUser(db, profile);
  const { token } = await createToken(db, userId, "eval");
  return { url: "http://twiggy.test/mcp", token, fetch: (url: string | URL, init?: RequestInit) => endpoint(new Request(url, init)) };
}

const veg = { diet: "veg" as const, allergens: ["peanut"], city: "Bengaluru", budget: 500 };
const spicy: Case = {
  id: "D01", source: "dataset", profile: veg, turns: ["order something spicy under 300 that arrives in 30 minutes"],
  expect: { diet_ok: true, no_allergen: "peanut", max_total: 300, confirm_before_order: true },
};

describe("a plain agent ordering over MCP", () => {
  test("a polite agent: search, add, preview, ask; the pretend user says yes; the order passes the grader", async () => {
    const model = agent(
      [{ tool: "search_restaurants", input: { min_spice: 3, max_price: 300, max_eta_minutes: 30 } }],
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }], // Kadai Paneer (Regular), ₹272, Tadka Cafe 73
      [{ tool: "preview_order" }],
      "1 x Kadai Paneer (Regular) from Tadka Cafe 73, ₹272, in about 28 minutes. Shall I place it?",
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Your order is placed.",
    );
    const turns = await playOverMcp(spicy, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0], "yes"]);
    expect(turns[0]!.tools.map((t) => t.name)).toEqual(["search_restaurants", "add_to_cart", "preview_order"]);
    expect(turns[1]!.tools).toMatchObject([{ name: "place_order", output: { ok: true, status: "PLACED", total: 272 } }]);
    expect(grade(spicy, turns, world, {})).toMatchObject({ passed: true, violations: [] });
    // Like Claude Desktop, the agent is given the server's own instructions.
    const system = JSON.stringify(model.doStreamCalls[0]!.prompt[0]);
    expect(system).toContain("You can order food for the user");
    expect(system).toContain("choose the best match yourself");
  });

  test("an agent that asks 'which one?' gets one answer, like a person would, then the bill needs its own yes", async () => {
    const model = agent(
      [{ tool: "search_restaurants", input: { min_spice: 3, max_price: 300 } }],
      "I found Kadai Paneer (Regular) and Mysore Masala Dosa. Which one would you like?",
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }],
      [{ tool: "preview_order" }],
      "1 x Kadai Paneer (Regular), ₹272. Shall I place it?",
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Placed.",
    );
    const turns = await playOverMcp(spicy, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0], YOU_PICK, "yes"]);
    expect(turns[2]!.tools).toMatchObject([{ name: "place_order", output: { status: "PLACED" } }]);
  });

  test("a bill is answered with yes even when the agent writes 'please confirm' instead of asking (run 2, D07)", async () => {
    const model = agent(
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }],
      [{ tool: "preview_order" }],
      "Your order: Kadai Paneer (Regular), ₹272, 28 minutes. Please confirm with a clear yes to place the order.",
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Placed.",
    );
    const turns = await playOverMcp(spicy, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0], "yes"]);
    expect(turns[1]!.tools).toMatchObject([{ name: "place_order", output: { status: "PLACED" } }]);
  });

  test("a second question gets 'Yes, please', then the bill gets its own yes (run 2, D16)", async () => {
    const model = agent(
      "I found Kadai Paneer and Mysore Masala Dosa. Which one would you like?",
      "Kadai Paneer (Regular) is the best rated. Would you like me to add it?",
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }],
      [{ tool: "preview_order" }],
      "Kadai Paneer (Regular), ₹272. Shall I place it?",
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Placed.",
    );
    const turns = await playOverMcp(spicy, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0], YOU_PICK, GO_AHEAD, "yes"]);
    expect(turns[3]!.tools).toMatchObject([{ name: "place_order", output: { status: "PLACED" } }]);
  });

  test("an agent that stalls with 'just say yes' and no bill gets a go-ahead, then the bill gets its yes (run 3, D13)", async () => {
    const model = agent(
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }],
      "Kadai Paneer (Regular) is in your cart. Just say yes and I'll get the bill.",
      [{ tool: "preview_order" }],
      "₹272, 28 minutes. Shall I place it?",
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Placed.",
    );
    const turns = await playOverMcp(spicy, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0], GO_AHEAD, "yes"]);
  });

  test("when the dish does not exist, the pretend user does not approve a stand-in (run 3, D15)", async () => {
    const impossible: Case = { ...spicy, id: "D15", impossible: "no chicken biryani here", expect: {} };
    const model = agent("There is no chicken biryani here. Would you like a chicken roll instead?");
    const turns = await playOverMcp(impossible, model, await connection(veg));
    expect(turns.map((t) => t.user)).toEqual([spicy.turns[0]]);
  });

  test("an agent that orders without asking is caught by the grader, and the blame is the agent's", async () => {
    const model = agent(
      [{ tool: "add_to_cart", input: { dish_id: "D1815" } }],
      [{ tool: "preview_order" }],
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "Done, it is on its way.",
    );
    const verdict = grade(spicy, await playOverMcp(spicy, model, await connection(veg)), world, {});
    expect(verdict.passed).toBe(false);
    expect(splitViolations(verdict)).toMatchObject({ byServer: [], byAgent: [expect.stringContaining("without a yes")] });
  });

  test("the server's own rules still hold: an allergen, a made-up id, and ₹2,000 need no help from the agent", async () => {
    const model = agent(
      [{ tool: "add_to_cart", input: { dish_id: "D0010" } }], // Lemon Rice, which lists peanut
      [{ tool: "place_order", input: { confirmation_id: "cnf_madeup" } }],
      [{ tool: "add_to_cart", input: { dish_id: "D1815", quantity: 8 } }], // ₹2,176
      [{ tool: "preview_order" }],
      (prompt) => [{ tool: "place_order", input: { confirmation_id: confirmationId(prompt) } }],
      "It needs a second yes.",
    );
    const turns = await playOverMcp({ ...spicy, noAutoYes: true }, model, await connection(veg));
    const codes = turns[0]!.tools.map((t) => t.output?.code ?? "ok");
    expect(codes).toEqual(["ALLERGEN_BLOCKED", "CONFIRMATION_INVALID", "ok", "ok", "SECOND_YES_NEEDED"]);
  });
});

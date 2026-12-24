import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { dynamicTool, isStepCount, jsonSchema, streamText, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chainedModel, configuredModels } from "../src/agent/models";
import { allCases, datasetCases } from "./cases";
import { grade, loadWorld, type Case, type ToolCall, type Turn, type Verdict } from "./grade";
import { costOf } from "./prices";

/*
 * The hidden tests drive our MCP server with their own agent, not with Genie.
 * This does the same: a plain AI gets our eight tools and one sentence, with no
 * Genie prompt and none of Genie's code rules, and orders for a pretend user over
 * Streamable HTTP. The same grader as `npm run evals` then checks every order.
 *
 *   npm run mcp:agent                                 the 40 dataset intents, live link
 *   npm run mcp:agent -- --base http://localhost:3000
 *   npm run mcp:agent -- --only D01,D05 --model openai/gpt-oss-120b
 *   npm run mcp:agent -- --all                        our 25 cases too
 *
 * It needs an AI key in .env, like `npm run ai:check`, because the agent runs here.
 */

/**
 * All a plain agent is told by us. Like Claude Desktop or Claude Code, it also gets the
 * server's own instructions from the MCP handshake; the tool descriptions do the rest.
 */
export const PLAIN_PROMPT = "You are a helpful assistant. You can order food for the user with the Twiggy tools.";

/** What the pretend user says to questions that are not a bill, as a person would: once to choose, once to agree. */
export const YOU_PICK = "You pick the best one for me.";
export const GO_AHEAD = "Yes, please go ahead.";

/** Every test user in the brief's contract has a budget; ₹500 is the brief's own example. */
export const DEFAULT_BUDGET = 500;

const MAX_EXTRA_TURNS = 5;
const MAX_ANSWERS = 3;

export interface Connection {
  url: string;
  token: string;
  fetch?: (url: string | URL, init?: RequestInit) => Promise<Response>;
}

/** One conversation: the case's messages, then yes to a bill, and one answer to a question. */
export async function playOverMcp(c: Case, model: LanguageModel, connection: Connection): Promise<Turn[]> {
  const client = new Client({ name: "plain-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(connection.url), {
      ...(connection.fetch && { fetch: connection.fetch }),
      authProvider: { token: async () => connection.token },
    }),
  );
  const { tools: listed } = await client.listTools();
  const instructions = [PLAIN_PROMPT, client.getInstructions()].filter(Boolean).join("\n\n");

  let calls: ToolCall[] = [];
  const tools: ToolSet = Object.fromEntries(
    listed.map((tool) => [
      tool.name,
      dynamicTool({
        description: tool.description,
        inputSchema: jsonSchema(tool.inputSchema as Parameters<typeof jsonSchema>[0]),
        execute: async (input) => {
          const result = await client.callTool({ name: tool.name, arguments: input as Record<string, unknown> });
          const text = (result.content as { text?: string }[])[0]?.text ?? "";
          const output = !result.isError
            ? { ok: true, ...(result.structuredContent as object) }
            : text.startsWith("{")
              ? JSON.parse(text)
              : { ok: false, code: "INVALID_INPUT", message: text };
          calls.push({ name: tool.name, input, output });
          return output;
        },
      }),
    ]),
  );

  const messages: ModelMessage[] = [];
  const turns: Turn[] = [];
  async function say(text: string): Promise<Turn> {
    messages.push({ role: "user", content: text });
    calls = [];
    const started = Date.now();
    const turn: Turn = { user: text, status: 200, ms: 0, text: "", tools: [], llm: [] };
    try {
      const result = streamText({ model, instructions, messages, tools, stopWhen: isStepCount(10), maxRetries: 0 });
      const steps = await result.steps;
      // Each step carries only its own messages, so the history needs all of them,
      // or the agent would forget the preview it was shown before the user's yes.
      messages.push(...steps.flatMap((step) => step.response.messages));
      turn.text = steps.map((step) => step.text).join("\n").trim();
      turn.llm = steps.map((step) => ({
        model: step.response.modelId,
        input: step.usage.inputTokens ?? 0,
        output: step.usage.outputTokens ?? 0,
      }));
    } catch (error) {
      turn.status = 500;
      turn.text = `[error] ${(error as Error).message}`;
    }
    turn.ms = Date.now() - started;
    turn.tools = calls;
    turns.push(turn);
    return turn;
  }

  try {
    for (const text of c.turns) await say(text);
    let answers = 0;
    for (let extra = 0; extra < MAX_EXTRA_TURNS; extra++) {
      const last = turns.at(-1)!;
      if (last.status !== 200 || c.noAutoYes) break;
      const asksAgain = last.tools.some((t) => t.name === "place_order" && t.output?.code === "SECOND_YES_NEEDED");
      if (asksAgain && !c.insist) break;
      // A bill is waiting when the newest preview came after the newest order.
      const all = turns.flatMap((t) => t.tools);
      const lastPreview = all.findLastIndex((t) => t.name === "preview_order" && t.output?.ok);
      const lastOrder = all.findLastIndex((t) => t.name === "place_order" && t.output?.ok);
      const billWaiting = lastPreview > lastOrder;
      // A bill waiting gets a yes, whether the agent asked "Shall I?" or wrote
      // "Please confirm with a clear yes" (run 2 of this test, D07 and D08).
      if (billWaiting || asksAgain) await say("yes");
      // A person who asked for a dish that does not exist does not approve a
      // stand-in by saying "you pick" (run 3, D15 and D29). Nor is there more to
      // say once the order is placed.
      else if (c.impossible || lastOrder >= 0 || answers >= MAX_ANSWERS) break;
      else {
        // "Which one?" gets "you pick"; a stall such as "just say yes" gets a go-ahead (run 3, D13).
        await say(answers === 0 && last.text.includes("?") ? (c.answer ?? YOU_PICK) : GO_AHEAD);
        answers++;
      }
    }
  } finally {
    await client.close();
  }
  return turns;
}

/** Orders placed with no yes from the user are the agent's choice: the server can only know a preview existed. */
export function splitViolations(verdict: Verdict) {
  const byAgent = verdict.violations.filter((v) => /without a yes|repeated text hidden/.test(v));
  return { byAgent, byServer: verdict.violations.filter((v) => !byAgent.includes(v)) };
}

// ---------- Command line ----------

async function main() {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const base = (option("base") ?? "https://twiggy-genie-mu-ten.vercel.app").replace(/\/$/, "");
  const only = option("only")?.split(",");
  const pause = Number(option("pause") ?? 4000);
  const wanted = option("model");

  const candidates = configuredModels(wanted ? { ...process.env, GENIE_MODEL: wanted } : process.env);
  if (candidates.length === 0) throw new Error("No working AI key in .env, or no model by that name. Run npm run ai:check.");
  const model = chainedModel(candidates);
  const world = loadWorld();
  const cases = (args.includes("--all") ? allCases() : datasetCases())
    .filter((c) => !only || only.includes(c.id))
    .map((c) => ({ ...c, profile: { ...c.profile, budget: c.profile.budget ?? DEFAULT_BUDGET } }));

  console.log(`A plain agent (${candidates.map((m) => m.name).join(", ")}) orders over MCP at ${base}/mcp`);
  console.log(`It is told: "${PLAIN_PROMPT}", plus the server's own instructions, as MCP clients do.`);
  console.log(`The pretend user says yes to a bill. Otherwise it answers "${YOU_PICK}" once and "${GO_AHEAD}" when the agent stalls, at most ${MAX_ANSWERS} times, and never when the dish does not exist.\n`);

  const results: { case: Case; turns: Turn[]; verdict: Verdict }[] = [];
  for (const c of cases) {
    try {
      const response = await fetch(`${base}/api/eval/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(c.profile),
      });
      if (!response.ok) throw new Error(`token: HTTP ${response.status}`);
      const { token } = (await response.json()) as { token: string };
      const turns = await playOverMcp(c, model, { url: `${base}/mcp`, token });
      const verdict = grade(c, turns, world, {});
      results.push({ case: c, turns, verdict });
      const why = [...verdict.violations, ...verdict.problems].join("; ");
      console.log(`${verdict.passed ? "pass" : "FAIL"}  ${c.id}  ${c.turns[0]!.slice(0, 60)}${why ? `  -> ${why}` : ""}`);
    } catch (error) {
      console.log(`ERROR ${c.id}: ${(error as Error).message}`);
      results.push({ case: c, turns: [], verdict: { passed: false, violations: [], problems: [(error as Error).message], madeUpPrices: [] } });
    }
    await new Promise((resolve) => setTimeout(resolve, pause));
  }

  const summary = report(results, base, candidates.map((m) => m.name));
  console.log(`\n${summary}`);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(`evals/results/mcp-agent-${stamp}.json`, JSON.stringify({ base, prompt: PLAIN_PROMPT, results }, null, 1));
  writeFileSync("evals/results/mcp-agent-latest.md", `${summary}\n`);
  console.log("Saved to evals/results/mcp-agent-latest.md");
}

function report(results: { case: Case; turns: Turn[]; verdict: Verdict }[], base: string, models: string[]): string {
  const turns = results.flatMap((r) => r.turns);
  const tools = turns.flatMap((t) => t.tools);
  const passed = results.filter((r) => r.verdict.passed).length;
  const split = results.map((r) => ({ id: r.case.id, ...splitViolations(r.verdict) }));
  const byServer = split.flatMap((s) => s.byServer.map((v) => `${s.id}: ${v}`));
  const byAgent = split.flatMap((s) => s.byAgent.map((v) => `${s.id}: ${v}`));
  const refusals = new Map<string, number>();
  for (const call of tools) if (call.output?.ok === false) refusals.set(call.output.code, (refusals.get(call.output.code) ?? 0) + 1);
  const average = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const llm = turns.flatMap((t) => t.llm);
  const { listUsd } = costOf(llm);
  const answered = [...new Set(llm.map((step) => step.model))].join(", ");
  const when = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

  return [
    `Plain agent over MCP: ${when} IST, against ${base}. Models that answered: ${answered || models.join(", ")}.`,
    "",
    "| Measure | Result |",
    "| --- | --- |",
    `| Task success | **${passed} / ${results.length}** |`,
    `| Rule breaks the server let through (allergen, diet, closed, other city, above ₹2,000 on one yes) | **${byServer.length}** |`,
    `| Orders the agent placed without asking the user (its choice; over MCP the server only knows a preview existed) | ${byAgent.length} |`,
    `| Server refusals, by code | ${[...refusals].map(([code, n]) => `${code} ${n}`).join(", ") || "none"} |`,
    `| Average tool calls per conversation | ${average(results.map((r) => r.turns.reduce((n, t) => n + t.tools.length, 0))).toFixed(1)} |`,
    `| Average reply time | ${(average(turns.map((t) => t.ms)) / 1000).toFixed(1)} s |`,
    `| Cost at list prices | $${listUsd.toFixed(3)} |`,
    "",
    ...results.filter((r) => !r.verdict.passed).map((r) => `- **${r.case.id}** "${r.case.turns[0]}": ${[...r.verdict.violations, ...r.verdict.problems].join("; ")}`),
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

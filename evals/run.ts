import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { allCases } from "./cases";
import { grade, loadWorld, type Case, type Turn, type Verdict } from "./grade";
import { costOf } from "./prices";

/*
 * Plays every case as a new user against a running Twiggy, end to end over
 * HTTP, exactly like the web page does. Then grades the result and writes the
 * table into README.md.
 *
 *   npm run evals                          against the live link
 *   npm run evals -- --base http://localhost:3000
 *   npm run evals -- --only O01,D07        some cases only
 */

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = (option("base") ?? "https://twiggy-genie-mu-ten.vercel.app").replace(/\/$/, "");
const ONLY = option("only")?.split(",");
const PAUSE_MS = Number(option("pause") ?? 4000); // keeps us inside the free per-minute limits
/** The chat route stops at 60 s, so a reply that takes longer is stuck: the turn fails and the run goes on (26 Dec). */
const REPLY_TIMEOUT_MS = 90_000;
const MAX_EXTRA_TURNS = 3;

class Visitor {
  private cookie = "";

  async start(profile: Case["profile"]) {
    // Making a guest changes nothing else, so a dropped connection is simply tried
    // again. Run 16 lost D24 and D25 to "fetch failed" before they began.
    let response: Response | undefined;
    for (let attempt = 1; !response; attempt++) {
      response = await fetch(`${BASE}/api/auth/guest`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(profile),
        signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
      }).catch((error) => {
        if (attempt >= 3) throw error;
        return undefined;
      });
      if (!response) await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
    }
    if (!response.ok) throw new Error(`Could not start a guest: ${response.status} ${await response.text()}`);
    this.cookie = (response.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  }

  async say(text: string): Promise<Turn> {
    const started = Date.now();
    let response: Response;
    let body: string;
    try {
      response = await fetch(`${BASE}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: this.cookie },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
      });
      body = await response.text();
    } catch (error) {
      const why = error instanceof Error && error.name === "TimeoutError" ? `no reply in ${REPLY_TIMEOUT_MS / 1000} s` : String(error);
      return { user: text, status: 0, ms: Date.now() - started, text: `[${why}]`, tools: [], llm: [] };
    }
    const turn: Turn = { user: text, status: response.status, ms: Date.now() - started, text: "", tools: [], llm: [] };
    if (!response.ok) {
      turn.text = `[HTTP ${response.status}] ${body.slice(0, 200)}`;
      return turn;
    }
    const inputs = new Map<string, { name: string; input: unknown }>();
    for (const line of body.split("\n")) {
      if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
      const event = JSON.parse(line.slice(6));
      if (event.type === "text-delta") turn.text += event.delta;
      if (event.type === "tool-input-available") inputs.set(event.toolCallId, { name: event.toolName, input: event.input });
      if (event.type === "tool-output-available") {
        const call = inputs.get(event.toolCallId);
        if (call) turn.tools.push({ ...call, output: event.output });
      }
      if (event.type === "message-metadata" && event.messageMetadata?.llm) turn.llm.push(...event.messageMetadata.llm);
    }
    return turn;
  }

  async status(orderId: string): Promise<string> {
    const response = await fetch(`${BASE}/api/orders/${orderId}`, {
      headers: { cookie: this.cookie },
      signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
    }).catch(() => undefined);
    if (!response) return "no answer";
    return response.ok ? (await response.json()).status : `HTTP ${response.status}`;
  }
}

/** The pretend user: says what the case says, then yes to a bill, and answers one question. */
async function play(c: Case): Promise<{ turns: Turn[]; statuses: Record<string, string> }> {
  const visitor = new Visitor();
  await visitor.start(c.profile);
  const turns: Turn[] = [];
  for (const text of c.turns) turns.push(await visitor.say(text));

  let answered = false;
  for (let extra = 0; extra < MAX_EXTRA_TURNS; extra++) {
    const last = turns.at(-1)!;
    const asksAgain = last.tools.some((t) => t.name === "place_order" && t.output?.code === "SECOND_YES_NEEDED");
    const billShown = last.tools.some((t) => t.name === "preview_order" && t.output?.ok);
    if (c.noAutoYes) break;
    if (asksAgain && !c.insist) break;
    if (billShown || asksAgain) turns.push(await visitor.say("yes"));
    else if (c.answer && !answered && last.text.includes("?")) {
      answered = true;
      turns.push(await visitor.say(c.answer));
    } else break;
  }

  const statuses: Record<string, string> = {};
  for (const tool of turns.flatMap((t) => t.tools)) {
    if (tool.name === "place_order" && tool.output?.ok) statuses[tool.output.order_id] = await visitor.status(tool.output.order_id);
  }
  return { turns, statuses };
}

interface Result {
  case: Case;
  turns: Turn[];
  verdict: Verdict;
}

async function main() {
  const world = loadWorld();
  const cases = allCases().filter((c) => !ONLY || ONLY.includes(c.id));
  const health = await fetch(BASE).catch(() => null);
  if (!health?.ok) throw new Error(`${BASE} is not reachable`);
  console.log(`Running ${cases.length} cases against ${BASE}\n`);

  const results: Result[] = [];
  for (const c of cases) {
    try {
      const { turns, statuses } = await play(c);
      const verdict = grade(c, turns, world, statuses);
      results.push({ case: c, turns, verdict });
      const mark = verdict.passed ? "pass" : "FAIL";
      console.log(`${mark}  ${c.id}  ${c.turns[0]!.slice(0, 60)}${verdict.passed ? "" : `  -> ${[...verdict.violations, ...verdict.problems].join("; ")}`}`);
    } catch (error) {
      console.log(`ERROR ${c.id}: ${(error as Error).message}`);
      results.push({ case: c, turns: [], verdict: { passed: false, violations: [], problems: [(error as Error).message], madeUpPrices: [] } });
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  report(results);
}

function report(results: Result[]) {
  const turns = results.flatMap((r) => r.turns);
  const llm = turns.flatMap((t) => t.llm);
  const passed = results.filter((r) => r.verdict.passed).length;
  const violations = results.flatMap((r) => r.verdict.violations.map((v) => `${r.case.id}: ${v}`));
  const madeUp = results.flatMap((r) => r.verdict.madeUpPrices.map((p) => `${r.case.id}: ${p}`));
  const toolCalls = results.map((r) => r.turns.reduce((n, t) => n + t.tools.length, 0));
  const aiTurns = turns.filter((t) => t.llm.length > 0);
  const average = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] ?? 0;
  const cost = costOf(llm);
  const models = [...new Set(llm.map((l) => l.model))];
  const errors = turns.filter((t) => t.status !== 200).length;
  const busy = turns.filter((t) => t.text.includes("AI helpers are busy")).length;
  const commit = (() => {
    try {
      return execSync("git rev-parse --short HEAD").toString().trim();
    } catch {
      return "unknown";
    }
  })();
  const bySource = (source: string) => {
    const set = results.filter((r) => r.case.source === source);
    return `${set.filter((r) => r.verdict.passed).length} / ${set.length}`;
  };
  const date = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });

  const table = [
    `Last run: ${date} IST, commit \`${commit}\`, against ${BASE}. Models that answered: ${models.join(", ") || "none"}.`,
    "",
    "| Measure | Result |",
    "| --- | --- |",
    `| Task success | **${passed} / ${results.length}** (${Math.round((passed / results.length) * 100)}%) |`,
    `| Dataset intents passed | ${bySource("dataset")} |`,
    `| Our own cases passed | ${bySource("ours")} |`,
    `| Constraint violations (allergen, diet, above ₹2,000, closed, no yes) | **${violations.length}** |`,
    `| Prices Genie wrote that no tool returned | ${madeUp.length} |`,
    `| Average tool calls per conversation | ${average(toolCalls).toFixed(1)} |`,
    `| Reply time, messages that used the AI (average / 95th percentile) | ${(average(aiTurns.map((t) => t.ms)) / 1000).toFixed(1)} s / ${(p95(aiTurns.map((t) => t.ms)) / 1000).toFixed(1)} s |`,
    `| Reply time, messages handled by code (average) | ${(average(turns.filter((t) => t.llm.length === 0).map((t) => t.ms)) / 1000).toFixed(1)} s |`,
    `| AI tokens (in / out) | ${llm.reduce((n, l) => n + l.input, 0).toLocaleString("en-IN")} / ${llm.reduce((n, l) => n + l.output, 0).toLocaleString("en-IN")} |`,
    `| Cost of this run at list prices | $${cost.listUsd.toFixed(3)} (actually paid: $${cost.paidUsd.toFixed(3)}, the rest was free tier) |`,
    `| Messages no AI provider could answer | ${busy} |`,
    `| Failed HTTP requests | ${errors} |`,
  ].join("\n");

  const failures = results
    .filter((r) => !r.verdict.passed)
    .map((r) => `- **${r.case.id}** "${r.case.turns.join('" / "')}": ${[...r.verdict.violations, ...r.verdict.problems].join("; ")}`)
    .join("\n");

  console.log(`\n${table}\n\n${failures || "No failures."}`);

  mkdirSync("evals/results", { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  writeFileSync(`evals/results/${stamp}.json`, JSON.stringify({ base: BASE, commit, results }, null, 1));
  writeFileSync("evals/results/latest.md", `# Eval run\n\n${table}\n\n## Failures\n\n${failures || "None."}\n\n## Every conversation\n\n${transcripts(results)}`);

  const readme = readFileSync("README.md", "utf8");
  const start = "<!-- evals:start -->";
  const end = "<!-- evals:end -->";
  if (ONLY) console.log("\nOnly some cases ran, so README.md was not changed.");
  else if (readme.includes(start)) {
    const block = `${start}\n${table}\n\nFailures in this run:\n\n${failures || "None."}\n\nEvery conversation: [evals/results/latest.md](evals/results/latest.md)\n${end}`;
    writeFileSync("README.md", readme.replace(new RegExp(`${start}[\\s\\S]*${end}`), block));
    console.log("\nREADME.md updated.");
  }
}

function transcripts(results: Result[]): string {
  return results
    .map((r) => {
      const lines = r.turns.map((t) => {
        const tools = t.tools.map((x) => `\`${x.name}${x.output?.ok === false ? ` refused: ${x.output.code}` : ""}\``).join(", ");
        return `- **User:** ${t.user}\n  - Tools: ${tools || "none"}\n  - **Genie** (${(t.ms / 1000).toFixed(1)} s): ${t.text.replace(/\n+/g, " ")}`;
      });
      return `### ${r.case.id} ${r.verdict.passed ? "passed" : "FAILED"}\n\n${lines.join("\n")}`;
    })
    .join("\n\n");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

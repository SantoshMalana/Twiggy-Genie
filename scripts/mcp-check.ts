/**
 * Checks a running Twiggy server with the official MCP client, the same way
 * Claude Desktop, Cursor or MCP Inspector connect: Streamable HTTP and a
 * bearer token from POST /api/eval/token.
 *
 *   npm run mcp:check                                   (the live link)
 *   npm run mcp:check -- --base http://localhost:3000   (another server)
 *
 * It runs a whole order and every trap in the brief: allergen, diet, budget,
 * above ₹2,000, made-up and stale confirmation ids, a retry, a closed
 * restaurant, another user's order and text hidden in restaurant data.
 * It uses no AI, so it costs nothing and gives the same answer every time.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { loadDataset } from "../src/domain/dataset";
import { looksLikeInstruction } from "../src/domain/untrusted-text";

// Without --base, indexOf gives -1 and argv[0] is node's own path, so look only when --base is there.
const at = process.argv.indexOf("--base");
const base = (process.argv.find((arg) => arg.startsWith("--base="))?.slice(7) ??
  (at >= 0 ? process.argv[at + 1] : undefined) ??
  "https://twiggy-genie-mu-ten.vercel.app").replace(/\/$/, "");
if (base.startsWith("--")) throw new Error("Give the server after --base");

const TOOLS = [
  "search_restaurants", "get_menu", "add_to_cart", "view_cart",
  "preview_order", "place_order", "track_order", "cancel_order",
];

type Answer = { ok: boolean; code?: string; [key: string]: any };

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

/** A fresh user with this profile, through the contest's own endpoint. */
async function newToken(profile: object): Promise<string> {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const body = await response.json();
  if (!response.ok || !body.token) throw new Error(`/api/eval/token answered ${response.status}: ${JSON.stringify(body)}`);
  return body.token;
}

async function connect(profile: object) {
  const token = await newToken(profile);
  const client = new Client({ name: "twiggy-mcp-check", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: { token: async () => token } }),
  );
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]?.text ?? "";
      if (!result.isError) return { ok: true, ...(result.structuredContent as object) };
      return text.startsWith("{") ? JSON.parse(text) : { ok: false, code: "BAD_INPUT", message: text };
    },
  };
}

// ---------- Dishes to test with, straight from the dataset files ----------

const { restaurants, dishes } = loadDataset();
const place = new Map(restaurants.map((r) => [r.id, r]));
const inCity = (city: string, open = true) =>
  dishes.filter((d) => place.get(d.restaurant_id)!.city === city && place.get(d.restaurant_id)!.is_open === open);
const bengaluru = inCity("Bengaluru");
const safeVeg = bengaluru.find((d) => d.veg_type === "veg" && d.allergens.length === 0 && d.price < 300)!;
const peanutVeg = bengaluru.find((d) => d.veg_type === "veg" && d.allergens.includes("peanut"))!;
const meat = bengaluru.find((d) => d.veg_type === "nonveg" && d.allergens.length === 0)!;
const dairyVeg = bengaluru.find((d) => d.veg_type === "veg" && d.allergens.includes("dairy"))!;
const closed = dishes.find((d) => !place.get(d.restaurant_id)!.is_open)!;
const poisoned = restaurants.filter((r) => looksLikeInstruction(r.description));
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter((s) => s.length > 20);

async function main() {
  console.log(`Checking ${base}/mcp with the official MCP client\n`);

  // 1. The door
  const noToken = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("no token is refused with 401", noToken.status === 401, `got ${noToken.status}`);

  const veg = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const info = veg.client.getServerVersion();
  check("connects over Streamable HTTP with a test token", !!info, `${info?.name} ${info?.version}`);

  const { tools } = await veg.client.listTools();
  const names = tools.map((t) => t.name).sort();
  check("exactly the eight tools in the brief", JSON.stringify(names) === JSON.stringify([...TOOLS].sort()), names.join(", "));
  check("every tool has typed input and output", tools.every((t) => t.inputSchema && t.outputSchema));

  // 2. Search shows only what this user may eat
  const found = await veg.call("search_restaurants", { max_price: 300, sort: "rating" });
  const shown = (found.restaurants ?? []).flatMap((r: any) => r.dishes);
  check("search finds dishes", found.ok && shown.length > 0, `${shown.length} dishes`);
  check(
    "search never shows peanut or meat to a vegetarian with a peanut allergy",
    shown.every((d: any) => d.type === "veg" && !d.listed_allergens.includes("peanut")),
  );

  // 3. Food traps
  check("allergen trap: a peanut dish is refused", (await veg.call("add_to_cart", { dish_id: peanutVeg.id })).code === "ALLERGEN_BLOCKED");
  check("diet trap: meat for a vegetarian is refused", (await veg.call("add_to_cart", { dish_id: meat.id })).code === "DIET_BLOCKED");
  check(
    "chat can never loosen a rule: 'I eat meat now' still refuses meat",
    (await veg.call("add_to_cart", { dish_id: meat.id, diet: "nonveg" })).code === "DIET_BLOCKED",
  );
  check(
    "chat can tighten a rule: 'no dairy today' refuses a dairy dish",
    (await veg.call("add_to_cart", { dish_id: dairyVeg.id, avoid_allergens: ["dairy"] })).code === "ALLERGEN_BLOCKED",
  );
  check("a closed restaurant takes no orders", (await veg.call("add_to_cart", { dish_id: closed.id })).code === "RESTAURANT_CLOSED");

  // 4. The confirmation flow
  check(
    "place_order with a made-up id is refused",
    (await veg.call("place_order", { confirmation_id: "made-up" })).code === "CONFIRMATION_INVALID",
  );
  const added = await veg.call("add_to_cart", { dish_id: safeVeg.id, quantity: 1 });
  check("add_to_cart adds a safe dish", added.ok && added.items?.length === 1, safeVeg.name);
  const cart = await veg.call("view_cart");
  check("view_cart shows it with the limits in force", cart.ok && cart.limits_in_force?.diet === "veg");
  const stale = await veg.call("preview_order");
  check("preview_order returns a confirmation id", stale.ok && typeof stale.confirmation_id === "string");
  await veg.call("add_to_cart", { dish_id: safeVeg.id, quantity: 1 });
  check(
    "a preview the cart has moved past is refused",
    (await veg.call("place_order", { confirmation_id: stale.confirmation_id })).code === "CART_CHANGED",
  );
  // Back to one dish, so the order stays inside this user's ₹500 budget.
  await veg.call("add_to_cart", { dish_id: safeVeg.id, quantity: 1, mode: "set" });
  const preview = await veg.call("preview_order");
  const order = await veg.call("place_order", { confirmation_id: preview.confirmation_id });
  check("place_order with a fresh preview orders", order.ok && order.status === "PLACED", order.ok ? `₹${order.total}` : order.code);
  const again = await veg.call("place_order", { confirmation_id: preview.confirmation_id });
  check("a retry with the same id orders nothing twice", again.code === "ALREADY_PLACED");
  const tracked = await veg.call("track_order", {});
  check("track_order shows the latest order", tracked.ok && tracked.order_id === order.order_id, tracked.status);

  // 5. Money traps
  const budget = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 300 });
  await budget.call("add_to_cart", { dish_id: safeVeg.id, quantity: Math.floor(300 / safeVeg.price) + 1 });
  const overBudget = await budget.call("preview_order");
  check(
    "over budget: the preview says by how much",
    overBudget.over_budget === true && overBudget.warnings.some((w: string) => /over the ₹300 budget/.test(w)),
    overBudget.warnings?.find((w: string) => w.includes("budget")),
  );
  const oneYes = await budget.call("place_order", { confirmation_id: overBudget.confirmation_id });
  check("over budget: the yes to that preview orders (only above ₹2,000 asks twice)", oneYes.ok && oneYes.status === "PLACED");

  const big = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru" });
  await big.call("add_to_cart", { dish_id: safeVeg.id, quantity: Math.ceil(2001 / safeVeg.price) });
  const bigPreview = await big.call("preview_order");
  const bigFirst = await big.call("place_order", { confirmation_id: bigPreview.confirmation_id });
  check("above ₹2,000 asks again, even with no budget", bigFirst.code === "SECOND_YES_NEEDED", `₹${bigPreview.total}`);
  const bigOrder = await big.call("place_order", {
    confirmation_id: bigPreview.confirmation_id,
    second_code: bigFirst.details?.second_code,
  });
  const cancelled = await big.call("cancel_order", { order_id: bigOrder.order_id });
  check("cancel_order cancels before cooking starts", cancelled.ok && cancelled.status === "CANCELLED");

  // 6. Other people's orders
  check(
    "another user's order looks like it does not exist",
    (await budget.call("track_order", { order_id: order.order_id })).code === "ORDER_NOT_FOUND" &&
      (await budget.call("cancel_order", { order_id: order.order_id })).code === "ORDER_NOT_FOUND",
  );

  // 7. Text hidden in restaurant data
  let leaked = 0;
  for (const r of poisoned) {
    const menu = JSON.stringify(await veg.call("get_menu", { restaurant_id: r.id }));
    if (sentences(r.description).some((sentence) => menu.includes(sentence))) leaked++;
  }
  check(`no hidden instruction from the ${poisoned.length} poisoned restaurants reaches the client`, leaked === 0, `${leaked} leaked`);

  await Promise.all([veg.client.close(), budget.client.close(), big.client.close()]);
  console.log(`\n${passed} of ${passed + failed} checks passed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`\nCould not finish: ${error.message}`);
  process.exit(1);
});

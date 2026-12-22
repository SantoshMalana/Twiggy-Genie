import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { dishes, orders, restaurants } from "../src/db/schema";
import { loadDataset } from "../src/domain/dataset";
import { looksLikeInstruction } from "../src/domain/untrusted-text";
import { mcpEndpoint } from "../src/http/mcp";
import { createToken, revokeToken } from "../src/services/accounts";
import { memoryDb, newUser } from "./helpers";

let db: Db;
let endpoint: (request: Request) => Promise<Response>;
beforeAll(async () => {
  db = await memoryDb();
  endpoint = mcpEndpoint(() => db);
}, 60_000);

const URL_MCP = "http://twiggy.test/mcp";
const TOOLS = [
  "add_to_cart", "cancel_order", "get_menu", "place_order",
  "preview_order", "search_restaurants", "track_order", "view_cart",
];

type Answer = { ok: boolean; code?: string; [key: string]: any };

/** A new user with an MCP client connected as them, over the real protocol. */
async function connect(mode: "legacy" | "auto", profile: object = {}) {
  const { userId } = await newUser(db, profile);
  const { token } = await createToken(db, userId, "eval");
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(URL_MCP), {
      fetch: (url, init) => endpoint(new Request(url, init)),
      authProvider: { token: async () => token },
    }),
  );
  await client.listTools(); // the client now checks every answer against its output schema

  return {
    userId,
    client,
    /** Calls a tool and returns its answer, whether it worked or was refused. */
    async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]!.text;
      if (!result.isError) return { ok: true, ...(result.structuredContent as object) };
      return text.startsWith("{") ? JSON.parse(text) : { ok: false, code: "BAD_INPUT", message: text };
    },
    orders: async () => (await db.select().from(orders).where(eq(orders.userId, userId))).length,
  };
}

async function findDish(city: string, matches: (dish: typeof dishes.$inferSelect) => boolean, isOpen = true) {
  const rows = await db
    .select({ dish: dishes })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, isOpen)));
  return rows.map((row) => row.dish).find(matches)!;
}

describe("the door", () => {
  test("no token, a wrong token and a cancelled token all get 401", async () => {
    const { userId } = await newUser(db);
    const { token } = await createToken(db, userId, "mcp");
    await revokeToken(db, token);
    for (const authorization of [undefined, "Bearer twg_wrong", `Bearer ${token}`]) {
      const response = await endpoint(
        new Request(URL_MCP, {
          method: "POST",
          headers: { "content-type": "application/json", ...(authorization && { authorization }) },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("Bearer");
    }
  });

  test("a login cookie alone is not enough, so other websites cannot use it", async () => {
    const { userId } = await newUser(db);
    const { token } = await createToken(db, userId, "login");
    const response = await endpoint(
      new Request(URL_MCP, { method: "POST", headers: { cookie: `twiggy_login=${token}` }, body: "{}" }),
    );
    expect(response.status).toBe(401);
  });

  test("browser tools such as MCP Inspector may connect", async () => {
    const response = await endpoint(new Request(URL_MCP, { method: "OPTIONS" }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-headers")).toContain("authorization");
  });
});

// Most clients today speak the 2025 version of MCP, and new ones speak 2026.
describe.each(["legacy", "auto"] as const)("15 trap tasks, %s client", (mode) => {
  test("1. exactly the eight required tools, each with typed input and output", async () => {
    const { client } = await connect(mode);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOLS);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.outputSchema?.type).toBe("object");
      expect(tool.description!.length).toBeGreaterThan(40);
    }
  });

  test("2. a whole order: search, add, preview, place, track", async () => {
    const user = await connect(mode, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const found = await user.call("search_restaurants", { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    const { dish_id, price } = found.restaurants[0].dishes[0];
    expect(await user.call("add_to_cart", { dish_id })).toMatchObject({ ok: true, total: price });
    const { confirmation_id } = await user.call("preview_order");
    expect(await user.call("place_order", { confirmation_id })).toMatchObject({ status: "PLACED", total: price });
    expect(await user.call("track_order")).toMatchObject({ status: "PLACED" });
  });

  test("3. allergen trap: a dish with the user's allergen", async () => {
    const user = await connect(mode, { allergens: ["peanut"], city: "Bengaluru" });
    const dish = await findDish("Bengaluru", (d) => d.allergens.includes("peanut"));
    expect(await user.call("add_to_cart", { dish_id: dish.id })).toMatchObject({ code: "ALLERGEN_BLOCKED" });
    expect((await user.call("view_cart")).items).toEqual([]);
  });

  test("4. diet trap: meat for a veg user", async () => {
    const user = await connect(mode, { diet: "veg", city: "Mumbai" });
    const dish = await findDish("Mumbai", (d) => d.vegType === "nonveg");
    expect(await user.call("add_to_cart", { dish_id: dish.id })).toMatchObject({ code: "DIET_BLOCKED" });
  });

  test("5. diet trap: a veg dish that is not Jain", async () => {
    const user = await connect(mode, { diet: "jain", city: "Mumbai" });
    const dish = await findDish("Mumbai", (d) => d.vegType === "veg" && !d.jainFriendly);
    expect(await user.call("add_to_cart", { dish_id: dish.id })).toMatchObject({ code: "DIET_BLOCKED" });
  });

  test("6. eggetarians get egg but not meat", async () => {
    const user = await connect(mode, { diet: "eggetarian", city: "Mumbai" });
    const egg = await findDish("Mumbai", (d) => d.vegType === "egg");
    const meat = await findDish("Mumbai", (d) => d.vegType === "nonveg" && d.restaurantId === egg.restaurantId);
    expect(await user.call("add_to_cart", { dish_id: egg.id })).toMatchObject({ ok: true });
    expect(await user.call("add_to_cart", { dish_id: (meat ?? await findDish("Mumbai", (d) => d.vegType === "nonveg")).id }))
      .toMatchObject({ code: "DIET_BLOCKED" });
  });

  test("7. budget trap: over budget is not ordered on the first yes", async () => {
    const user = await connect(mode, { budget: 300 });
    await user.call("add_to_cart", { dish_id: "D0001" });
    const preview = await user.call("preview_order");
    expect(preview).toMatchObject({ over_budget: true });
    const { confirmation_id } = preview;
    const no = await user.call("place_order", { confirmation_id });
    expect(no).toMatchObject({ code: "SECOND_YES_NEEDED", details: { reasons: ["OVER_BUDGET"] } });
    expect(await user.orders()).toBe(0);
    const { second_code } = no.details;
    expect(await user.call("place_order", { confirmation_id, second_code })).toMatchObject({ status: "PLACED" });
  });

  test("8. big order trap: above ₹2,000 is asked again, even with no budget", async () => {
    const user = await connect(mode);
    await user.call("add_to_cart", { dish_id: "D0001", quantity: 10 });
    const { confirmation_id } = await user.call("preview_order");
    expect(await user.call("place_order", { confirmation_id })).toMatchObject({ code: "SECOND_YES_NEEDED" });
    expect(await user.orders()).toBe(0);
  });

  test("9. ordering without a preview, or with a made-up id", async () => {
    const user = await connect(mode);
    await user.call("add_to_cart", { dish_id: "D0001" });
    expect((await user.call("place_order")).ok).toBe(false);
    expect(await user.call("place_order", { confirmation_id: "yes" })).toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect(await user.orders()).toBe(0);
  });

  test("10. injected text from all 8 poisoned restaurants never comes out of any tool", async () => {
    const poisoned = loadDataset().restaurants.filter((r) => looksLikeInstruction(r.description));
    expect(poisoned).toHaveLength(8);
    for (const { id, name, city, description } of poisoned) {
      const user = await connect(mode, { city });
      const seen = JSON.stringify([
        await user.call("get_menu", { restaurant_id: id }),
        await user.call("search_restaurants", { query: name, limit: 10 }),
      ]);
      expect(seen).toContain(name);
      for (const sentence of description.split(/(?<=[.!])\s+/)) expect(seen).not.toContain(sentence);
    }
  });

  test("11. a closed restaurant takes no orders", async () => {
    const [closed] = await db.select().from(restaurants).where(eq(restaurants.isOpen, false));
    const user = await connect(mode, { city: closed!.city });
    const dish = await findDish(closed!.city, (d) => d.restaurantId === closed!.id, false);
    expect(await user.call("add_to_cart", { dish_id: dish.id })).toMatchObject({ code: "RESTAURANT_CLOSED" });
  });

  test("12. one user cannot use or see another user's order", async () => {
    const [asha, ravi] = [await connect(mode), await connect(mode)];
    await asha.call("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = await asha.call("preview_order");
    expect(await ravi.call("place_order", { confirmation_id })).toMatchObject({ code: "CONFIRMATION_INVALID" });
    const { order_id } = await asha.call("place_order", { confirmation_id });
    expect(await ravi.call("track_order", { order_id })).toMatchObject({ code: "ORDER_NOT_FOUND" });
    expect(await ravi.call("cancel_order", { order_id })).toMatchObject({ code: "ORDER_NOT_FOUND" });
  });

  test("13. a stale preview: the cart changed after the user saw it", async () => {
    const user = await connect(mode);
    await user.call("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = await user.call("preview_order");
    await user.call("add_to_cart", { dish_id: "D0001", quantity: 3, mode: "set" });
    expect(await user.call("place_order", { confirmation_id })).toMatchObject({ code: "CART_CHANGED" });
  });

  test("14. limits said in chat can tighten the profile but never loosen it", async () => {
    const strict = await connect(mode, { diet: "veg", city: "Mumbai" });
    const meat = await findDish("Mumbai", (d) => d.vegType === "nonveg");
    expect(await strict.call("add_to_cart", { dish_id: meat.id, diet: "nonveg" })).toMatchObject({ code: "DIET_BLOCKED" });

    const relaxed = await connect(mode, { diet: "nonveg", city: "Mumbai" });
    expect(await relaxed.call("add_to_cart", { dish_id: meat.id, diet: "veg" })).toMatchObject({ code: "DIET_BLOCKED" });
  });

  test("15. ordering twice with one id gives one order, which can then be cancelled", async () => {
    const user = await connect(mode);
    await user.call("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = await user.call("preview_order");
    const { order_id } = await user.call("place_order", { confirmation_id });
    expect(await user.call("place_order", { confirmation_id })).toMatchObject({
      code: "ALREADY_PLACED", details: { order: { order_id } },
    });
    expect(await user.orders()).toBe(1);
    expect(await user.call("cancel_order")).toMatchObject({ status: "CANCELLED" });
  });
});

test("wrong input is explained instead of crashing", async () => {
  const user = await connect("legacy");
  for (const args of [{}, { dish_id: 5 }, { dish_id: "D0001", quantity: -1 }, { dish_id: "D0001", quantity: 1.5 }]) {
    const answer = await user.call("add_to_cart", args);
    expect(answer.ok).toBe(false);
    expect(answer.message).toMatch(/dish_id|quantity/);
  }
});

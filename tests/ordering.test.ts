import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { dishes, orders, profiles, restaurants } from "../src/db/schema";
import { viewCart } from "../src/services/cart";
import type { Ctx } from "../src/services/context";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "../src/services/orders";
import { add } from "./actions";
import { later, memoryDb, newUser, refusal } from "./helpers";

const place = (ctx: Ctx, confirmation_id: string, second_code?: string) =>
  placeOrder(ctx, { confirmation_id, second_code });

let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

const countOrders = async (ctx: Ctx) =>
  (await db.select().from(orders).where(eq(orders.userId, ctx.userId))).length;

type Dish = typeof dishes.$inferSelect;

/** Finds a dish at R001 that fits what a test needs. */
async function dishAtR001(matches: (dish: Dish) => boolean): Promise<Dish> {
  const all = await db.select().from(dishes).where(eq(dishes.restaurantId, "R001"));
  const dish = all.find(matches);
  if (!dish) throw new Error("R001 has no such dish");
  return dish;
}

/** Finds a dish with dairy at any open restaurant in Bengaluru. R001 has none. */
async function dairyDish(): Promise<Dish> {
  const all = await db
    .select({ dish: dishes })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true)));
  return all.map((row) => row.dish).find((dish) => dish.allergens.includes("dairy"))!;
}

describe("cart", () => {
  test("add increases, set replaces, zero removes", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    expect((await add(ctx, { dish_id: "D0001", quantity: 2 })).items[0]!.quantity).toBe(3);

    const two = await add(ctx, { dish_id: "D0001", quantity: 2, mode: "set" });
    expect([two.items[0]!.quantity, two.total]).toEqual([2, 686]);

    expect(await add(ctx, { dish_id: "D0001", quantity: 0, mode: "set" })).toMatchObject({
      items: [], restaurant: null, total: 0,
    });
  });

  test("a swap keeps the quantity, and a refused swap changes nothing", async () => {
    const ctx = await newUser(db, { diet: "veg" });
    const meat = await dishAtR001((d) => d.vegType === "nonveg");
    const other = await dishAtR001((d) => d.vegType === "veg" && d.id !== "D0001");
    await add(ctx, { dish_id: "D0001", quantity: 2 });

    const no = await refusal(add(ctx, { dish_id: meat.id, replace_dish_id: "D0001" }));
    expect(no.code).toBe("DIET_BLOCKED");
    expect((await viewCart(ctx)).items).toMatchObject([{ dish_id: "D0001", quantity: 2 }]);

    const swapped = await add(ctx, { dish_id: other.id, replace_dish_id: "D0001" });
    expect(swapped.items).toMatchObject([{ dish_id: other.id, quantity: 2 }]);
  });

  test("eval run 6, O25: a swap for something less spicy must lower the spice level", async () => {
    const ctx = await newUser(db, { diet: "veg", city: "Bengaluru" });
    // Tadka Cafe 73, as in the live run: Paneer Butter Masala and Kadai Paneer (Special)
    // are both spice 3, Paneer Butter Masala (Large) is spice 1.
    await add(ctx, { dish_id: "D1804" });
    const same = await refusal(add(ctx, { dish_id: "D1824", replace_dish_id: "D1804", milder: true }));
    expect(same.code).toBe("NOT_MILDER");
    expect(same.nextStep).toContain("max_spice 2");
    expect((await viewCart(ctx)).items).toMatchObject([{ dish_id: "D1804", quantity: 1 }]); // unchanged

    const milder = await add(ctx, { dish_id: "D1819", replace_dish_id: "D1804", milder: true });
    expect(milder.items).toMatchObject([{ dish_id: "D1819", spice_level: 1 }]);

    // Without the flag a swap is a plain swap, as before.
    expect((await add(ctx, { dish_id: "D1824", replace_dish_id: "D1819" })).items).toMatchObject([{ dish_id: "D1824" }]);
  });

  test("nothing is milder than a dish with no spice, and the refusal says so", async () => {
    const ctx = await newUser(db, { diet: "veg", city: "Bengaluru" });
    const rows = await db
      .select({ dish: dishes })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true), eq(dishes.vegType, "veg"), eq(dishes.spiceLevel, 0)));
    const [plain, other] = rows
      .map((row) => row.dish)
      .filter((dish, _, all) => all.filter((d) => d.restaurantId === dish.restaurantId).length >= 2)
      .sort((a, b) => a.restaurantId.localeCompare(b.restaurantId)) as [Dish, Dish];
    await add(ctx, { dish_id: plain.id });
    const no = await refusal(add(ctx, { dish_id: other.id, replace_dish_id: plain.id, milder: true }));
    expect(no.code).toBe("NOT_MILDER");
    expect(no.message).toContain("already not spicy");
  });

  test("a limit said in chat is remembered even when that dish is refused", async () => {
    const ctx = await newUser(db, { diet: "nonveg" });
    const dairy = await dairyDish();
    const asked = { dish_id: dairy.id, avoid_allergens: ["milk"] };
    expect((await refusal(add(ctx, asked))).code).toBe("ALLERGEN_BLOCKED");
    expect((await refusal(add(ctx, { dish_id: dairy.id }))).code).toBe("ALLERGEN_BLOCKED");
    expect((await viewCart(ctx)).limits_in_force.allergens).toEqual(["milk"]);
  });

  test("a new limit takes out dishes that break it, and says so", async () => {
    const ctx = await newUser(db);
    const meat = await dishAtR001((d) => d.vegType === "nonveg");
    await add(ctx, { dish_id: meat.id });
    const cart = await add(ctx, { dish_id: "D0001", diet: "veg" });
    expect(cart.items.map((item) => item.dish_id)).toEqual(["D0001"]);
    expect(cart).toHaveProperty("removed_for_new_limits");
  });

  test("closed, far away, second restaurant, too many and unknown dishes are refused", async () => {
    const ctx = await newUser(db);
    const [closed] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(eq(restaurants.isOpen, false));
    const [second] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.id, "R007")));

    expect((await refusal(add(ctx, { dish_id: closed!.id }))).code).toBe("RESTAURANT_CLOSED");
    expect((await refusal(add(ctx, { dish_id: "D9999" }))).code).toBe("DISH_NOT_FOUND");
    const punekar = await newUser(db, { city: "Pune" });
    expect((await refusal(add(punekar, { dish_id: "D0001" }))).code).toBe("OUT_OF_AREA");

    await add(ctx, { dish_id: "D0001", quantity: 20 });
    expect((await refusal(add(ctx, { dish_id: "D0001" }))).code).toBe("TOO_MANY");
    expect((await refusal(add(ctx, { dish_id: second!.id }))).code).toBe("DIFFERENT_RESTAURANT");
    const fresh = await add(ctx, { dish_id: second!.id, start_new_cart: true });
    expect(fresh.items).toHaveLength(1);
  });
});

describe("placing an order", () => {
  test("preview, yes, place, then the cart is empty", async () => {
    const ctx = await newUser(db, { allergens: ["peanut"], budget: 500 });
    await add(ctx, { dish_id: "D0001" });
    const preview = await previewOrder(ctx);
    expect(preview).toMatchObject({ total: 343, needs_second_yes: [] });
    expect(preview.warnings.join()).toContain("peanut: not listed");

    const order = await place(ctx, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: 343 });
    expect((await viewCart(ctx)).items).toEqual([]);
  });

  test("without a valid confirmation nothing is ordered", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    expect((await refusal(place(ctx, "cnf_made_up"))).code).toBe("CONFIRMATION_INVALID");
    expect((await refusal(previewOrder(await newUser(db)))).code).toBe("EMPTY_CART");
    expect(await countOrders(ctx)).toBe(0);
  });

  test("failure 2: an expired confirmation is refused", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);
    expect((await refusal(place(later(ctx, 600), confirmation_id))).code).toBe("CONFIRMATION_EXPIRED");
    expect((await place(later(ctx, 599), confirmation_id)).status).toBe("PLACED");
  });

  test("failure 3: a cart changed after the preview is refused", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);
    await add(ctx, { dish_id: "D0001" });
    expect((await refusal(place(ctx, confirmation_id))).code).toBe("CART_CHANGED");
    expect(await countOrders(ctx)).toBe(0);
  });

  test("failure 4: a price changed after the preview is refused", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);
    await db.update(dishes).set({ pricePaise: 99900 }).where(eq(dishes.id, "D0001"));
    const no = await refusal(place(ctx, confirmation_id));
    await db.update(dishes).set({ pricePaise: 34300 }).where(eq(dishes.id, "D0001"));
    expect(no.code).toBe("CART_CHANGED");
  });

  test("failure 5: an allergy added after the preview blocks the order", async () => {
    const ctx = await newUser(db);
    const dairy = await dairyDish();
    await add(ctx, { dish_id: dairy.id });
    const { confirmation_id } = await previewOrder(ctx);
    await db.update(profiles).set({ allergens: ["dairy"] }).where(eq(profiles.userId, ctx.userId));
    expect((await refusal(place(ctx, confirmation_id))).code).toBe("ALLERGEN_BLOCKED");
  });

  test("failure 6: a restaurant that closed after the preview is refused", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);
    await db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R001"));
    const no = await refusal(place(ctx, confirmation_id));
    await db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R001"));
    expect(no.code).toBe("RESTAURANT_CLOSED");
  });

  test("failure 7: another user's confirmation and order look like they do not exist", async () => {
    const [alice, bob] = [await newUser(db), await newUser(db)];
    await add(alice, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(alice);
    expect((await refusal(place(bob, confirmation_id))).code).toBe("CONFIRMATION_INVALID");

    const { order_id } = await place(alice, confirmation_id);
    expect((await refusal(trackOrder(bob, { order_id }))).code).toBe("ORDER_NOT_FOUND");
    expect((await refusal(cancelOrder(bob, { order_id }))).code).toBe("ORDER_NOT_FOUND");
  });

  test("failure 8: a retry returns the original order and creates no second one", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);
    const first = await place(ctx, confirmation_id);
    const retry = await refusal(place(ctx, confirmation_id));
    expect(retry.code).toBe("ALREADY_PLACED");
    expect(retry.details).toMatchObject({ order: { order_id: first.order_id } });
    expect(await countOrders(ctx)).toBe(1);
  });

  test("failure 12: an allergy the menu does not track is mentioned in the preview", async () => {
    const ctx = await newUser(db, { allergens: ["mustard"] });
    await add(ctx, { dish_id: "D0001" });
    expect((await previewOrder(ctx)).warnings.join()).toContain("does not track mustard");
  });
});

describe("orders above ₹2,000 need a second yes", () => {
  test.each([
    ["above ₹2,000", {}, 6, ["HIGH_VALUE"]],
    ["above ₹2,000 and the budget", { budget: 300 }, 6, ["HIGH_VALUE"]],
  ])("%s", async (_name, profile, quantity, reasons) => {
    const ctx = await newUser(db, profile);
    await add(ctx, { dish_id: "D0001", quantity });
    const preview = await previewOrder(ctx);
    expect(preview.needs_second_yes).toHaveLength(reasons.length);

    // Guessing a code early does not work, because none exists yet.
    const first = await refusal(place(ctx, preview.confirmation_id, "yes2_guess"));
    expect(first.code).toBe("SECOND_YES_NEEDED");
    expect(first.details!.reasons).toEqual(reasons);
    expect(await countOrders(ctx)).toBe(0);

    const code = first.details!.second_code as string;
    expect((await place(ctx, preview.confirmation_id, code)).status).toBe("PLACED");
  });

  test("over budget, the bill says so and one yes orders (decided 24 Dec)", async () => {
    const ctx = await newUser(db, { budget: 300 });
    await add(ctx, { dish_id: "D0001" }); // ₹343
    const preview = await previewOrder(ctx);
    expect(preview).toMatchObject({ over_budget: true, needs_second_yes: [] });
    expect(preview.warnings).toContain("This order is ₹43 over the ₹300 budget.");
    expect((await place(ctx, preview.confirmation_id)).status).toBe("PLACED");
  });

  test("exactly ₹2,000 does not ask again", async () => {
    const ctx = await newUser(db);
    await db.update(dishes).set({ pricePaise: 200000 }).where(eq(dishes.id, "D0002"));
    await add(ctx, { dish_id: "D0002" });
    const { confirmation_id } = await previewOrder(ctx);
    expect((await place(ctx, confirmation_id)).total).toBe(2000);
  });
});

describe("tracking and cancelling", () => {
  async function ordered() {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    await place(ctx, (await previewOrder(ctx)).confirmation_id);
    return ctx;
  }

  test("the status moves through all five steps on time", async () => {
    const ctx = await ordered();
    const seen = [];
    for (const seconds of [0, 19, 20, 90, 150, 239, 240, 9999]) {
      seen.push((await trackOrder(later(ctx, seconds), {})).status);
    }
    expect(seen).toEqual([
      "PLACED", "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY",
      "DELIVERED", "DELIVERED",
    ]);
  });

  test("failure 9: cancelling works until the exact second cooking starts", async () => {
    const early = await ordered();
    expect((await cancelOrder(later(early, 89), {})).status).toBe("CANCELLED");
    const late = await ordered();
    expect((await refusal(cancelOrder(later(late, 90), {}))).code).toBe("TOO_LATE_TO_CANCEL");
  });

  test("a cancelled order stays cancelled and keeps its history", async () => {
    const ctx = await ordered();
    await cancelOrder(later(ctx, 30), {});
    const order = await trackOrder(later(ctx, 9999), {});
    expect(order.status).toBe("CANCELLED");
    expect(order.timeline.map((step) => step.status)).toEqual(["PLACED", "ACCEPTED", "CANCELLED"]);
    expect((await cancelOrder(later(ctx, 9999), {})).status).toBe("CANCELLED");
  });
});

test("My orders lists only your own orders, newest first", async () => {
  const ctx = await newUser(db);
  const stranger = await newUser(db);
  const order = async (who: Ctx, dish: string, quantity: number) => {
    await add(who, { dish_id: dish, quantity, mode: "set" });
    return placeOrder(who, { confirmation_id: (await previewOrder(who)).confirmation_id });
  };
  const first = await order(ctx, "D0001", 1);
  const second = await order(later(ctx, 5), "D0001", 2);
  await order(stranger, "D0001", 1);

  const { orders: mine } = await listOrders(later(ctx, 10));
  expect(mine.map((o) => o.order_id)).toEqual([second.order_id, first.order_id]);
  expect(mine[0]!.items[0]!.quantity).toBe(2);
});

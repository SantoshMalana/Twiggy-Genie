import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { dishes, profiles, restaurants } from "../src/db/schema";
import { viewCart } from "../src/services/cart";
import type { Ctx } from "../src/services/context";
import {
  addPicksToCart, closeGroup, invitePreview, joinGroup, myGroup, pickDish, startGroup, viewGroup,
} from "../src/services/groups";
import { placeOrder, previewOrder } from "../src/services/orders";
import { settings } from "../src/settings";
import { add } from "./actions";
import { later, memoryDb, newUser, refusal } from "./helpers";

type Dish = typeof dishes.$inferSelect;

let db: Db;
// One open Bengaluru restaurant with every kind of dish these tests need.
let place: { id: string; peanut: Dish; meat: Dish; safe: Dish; other: Dish };
let elsewhere: Dish;

beforeAll(async () => {
  db = await memoryDb();
  const rows = await db
    .select({ dish: dishes })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true)));
  const byPlace = new Map<string, Dish[]>();
  for (const { dish } of rows) byPlace.set(dish.restaurantId, [...(byPlace.get(dish.restaurantId) ?? []), dish]);
  for (const [id, menu] of byPlace) {
    const veg = menu.filter((d) => d.vegType === "veg");
    const peanut = veg.find((d) => d.allergens.includes("peanut"));
    const meat = menu.find((d) => d.vegType === "nonveg" && !d.allergens.includes("peanut"));
    const safe = veg.find((d) => d.allergens.length === 0);
    // A veg dish with some other allergen, for a friend who adds that allergy later.
    const other = veg.find((d) => d.allergens.length > 0 && !d.allergens.includes("peanut"));
    if (peanut && meat && safe && other) {
      place = { id, peanut, meat, safe, other };
      break;
    }
  }
  if (!place) throw new Error("No restaurant fits the tests");
  elsewhere = rows.map((row) => row.dish).find((d) => d.restaurantId !== place.id && d.allergens.length === 0)!;
}, 60_000);

/** A host with a peanut allergy who eats anything else, and a group from their cart. */
async function hostWithGroup() {
  const host = await newUser(db, { allergens: ["peanut"] });
  await add(host, { dish_id: place.safe.id });
  const group = await startGroup(host, { host_name: "Santosh" });
  return { host, code: group.code };
}

const pick = (ctx: Ctx, code: string, dish: Dish, quantity = 1) => pickDish(ctx, code, { dish_id: dish.id, quantity });

describe("group orders", () => {
  test("a group needs a cart with a restaurant, and the link shows a stranger only the basics", async () => {
    const empty = await newUser(db);
    expect((await refusal(startGroup(empty, { host_name: "A" }))).code).toBe("EMPTY_CART");

    const { code } = await hostWithGroup();
    const stranger = await newUser(db, { diet: "veg" });
    const seen = await viewGroup(stranger, code);
    expect(seen).toMatchObject({ role: "visitor", status: "open", host_name: "Santosh", members: [], menu: null });
    expect(seen.restaurant.restaurant_id).toBe(place.id);
    expect((await refusal(viewGroup(stranger, "not-a-real-code"))).code).toBe("GROUP_NOT_FOUND");
    // Before logging in, the link shows who invited you and from where, and nothing else.
    expect(await invitePreview(db, code)).toEqual({
      host_name: "Santosh",
      restaurant_name: seen.restaurant.name,
      status: "open",
    });
  });

  test("a friend's menu leaves out dishes that break their own limits or the host's", async () => {
    const { code } = await hostWithGroup();
    const friend = await newUser(db, { diet: "veg" });
    const joined = await joinGroup(friend, code, { name: "Priya" });
    expect(joined.role).toBe("member");

    const ids = joined.menu!.dishes.map((d) => d.dish_id);
    expect(ids).toContain(place.safe.id);
    expect(ids).not.toContain(place.peanut.id); // the host is allergic
    expect(ids).not.toContain(place.meat.id); // the friend is vegetarian
    expect(joined.menu!.hidden).toBeGreaterThanOrEqual(2);
  });

  test("picks are checked for the friend and the host, in code", async () => {
    const { host, code } = await hostWithGroup();
    const friend = await newUser(db, { diet: "veg" });
    const outsider = await newUser(db);

    expect((await refusal(pick(friend, code, place.safe))).code).toBe("NOT_IN_GROUP");
    await joinGroup(friend, code, { name: "Priya" });

    const forHost = await refusal(pick(friend, code, place.peanut));
    expect(forHost.code).toBe("ALLERGEN_BLOCKED");
    expect(forHost.message).toContain("Santosh's order");
    expect(forHost.message).toContain(place.peanut.name); // the dish name stays as it is
    expect((await refusal(pick(friend, code, place.meat))).code).toBe("DIET_BLOCKED");
    expect((await refusal(pick(friend, code, elsewhere))).code).toBe("DIFFERENT_RESTAURANT");
    expect((await refusal(pick(host, code, place.safe))).code).toBe("HOST_USES_OWN_CART");
    expect((await refusal(addPicksToCart(outsider, code))).code).toBe("HOST_ONLY");

    const picked = await pick(friend, code, place.safe, 2);
    expect(picked.members[0]).toMatchObject({ name: "Priya", you: true, subtotal: (place.safe.pricePaise * 2) / 100 });
    expect(picked.waiting_picks).toBe(1);
    // Nothing reaches the host's cart until the host adds it.
    expect((await viewCart(host)).items[0]!.quantity).toBe(1);
  });

  test("the host adds picks through the normal cart checks, and then a pick is fixed", async () => {
    const { host, code } = await hostWithGroup();
    const priya = await newUser(db, { diet: "veg" });
    const ravi = await newUser(db);
    await joinGroup(priya, code, { name: "Priya" });
    await joinGroup(ravi, code, { name: "Ravi" });
    await pick(priya, code, place.safe, 2);
    await pick(ravi, code, place.other);
    // Ravi adds an allergy after picking. His own limits are checked again when the host adds picks.
    await db.update(profiles).set({ allergens: [place.other.allergens[0]!] }).where(eq(profiles.userId, ravi.userId));

    const result = await addPicksToCart(host, code);
    expect(result.added).toBe(1);
    expect(result.refused).toEqual([expect.objectContaining({ name: "Ravi", dish: place.other.name })]);
    expect((await viewCart(host)).items).toEqual([expect.objectContaining({ dish_id: place.safe.id, quantity: 3 })]);
    expect(result.group.waiting_picks).toBe(1);

    expect((await refusal(pick(priya, code, place.safe, 5))).code).toBe("PICK_IN_CART");
    // Adding again does not add twice.
    expect((await addPicksToCart(host, code)).added).toBe(0);
    expect((await viewCart(host)).items[0]!.quantity).toBe(3);
  });

  test("after the host orders, everyone sees the order and the group stops taking picks", async () => {
    const { host, code } = await hostWithGroup();
    const friend = await newUser(db, { diet: "veg" });
    await joinGroup(friend, code, { name: "Priya" });
    await pick(friend, code, place.safe);
    await addPicksToCart(host, code);
    expect((await myGroup(host)).group?.code).toBe(code);

    const preview = await previewOrder(host);
    await placeOrder(host, { confirmation_id: preview.confirmation_id });

    const seen = await viewGroup(friend, code);
    expect(seen.status).toBe("ordered");
    expect(seen.order).toMatchObject({ status: "PLACED", total: (place.safe.pricePaise * 2) / 100 });
    expect(seen.members[0]!.picks[0]!.in_cart).toBe(true);
    expect((await refusal(pick(friend, code, place.safe, 2))).code).toBe("GROUP_CLOSED");
    expect((await myGroup(host)).group).toBeNull();
  });

  test("a group can be ended, it expires, and it has a size limit", async () => {
    const { host, code } = await hostWithGroup();
    const late = later(await newUser(db), settings.group.hours * 3600 + 1);
    expect((await refusal(joinGroup(late, code, { name: "Late" }))).message).toContain("expired");

    for (let i = 0; i < settings.group.maxMembers; i++) await joinGroup(await newUser(db), code, { name: `Friend ${i}` });
    expect((await refusal(joinGroup(await newUser(db), code, { name: "One more" }))).code).toBe("GROUP_FULL");

    await closeGroup(host, code);
    expect((await refusal(joinGroup(await newUser(db), code, { name: "After" }))).code).toBe("GROUP_CLOSED");
    // Starting again reopens the same link for the same cart.
    expect((await startGroup(host, { host_name: "Santosh" })).status).toBe("open");
  });
});

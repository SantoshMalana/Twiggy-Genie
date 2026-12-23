import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { cartItems, carts, dishes, restaurants } from "../db/schema";
import { etaMinutes } from "../domain/eta";
import { checkDish, DIETS, stricterDiet, type FoodLimits } from "../domain/rules";
import { settings } from "../settings";
import { getProfile, type Profile } from "./accounts";
import type { Dish, Restaurant } from "./catalogue";
import type { Ctx } from "./context";
import { Refusal } from "./refusal";

export const addToCartInput = z.object({
  dish_id: z.string().trim().describe("An id such as D0001, from search_restaurants or get_menu"),
  quantity: z.number().int().min(0).max(settings.order.maxQuantity).optional()
    .describe("Defaults to 1. With mode 'set', 0 removes the dish"),
  mode: z.enum(["add", "set"]).default("add")
    .describe("'add' increases the quantity. 'set' makes it exactly this number, as in 'make it two'"),
  replace_dish_id: z.string().trim().optional()
    .describe("For a swap: the dish in the cart to take out. Keeps its quantity unless you give one"),
  milder: z.boolean().optional()
    .describe("For a swap the user wants less spicy. The swap is refused unless the new dish is milder than the old one"),
  start_new_cart: z.boolean().default(false)
    .describe("Empty the cart first. Only after the user agrees to change restaurant"),
  diet: z.enum(DIETS).optional()
    .describe("Only if the user said it in chat. Added to their saved diet for this cart"),
  avoid_allergens: z.array(z.string().max(40)).max(20).optional()
    .describe("Only if the user said it in chat. Added to their saved allergies for this cart"),
});
export type AddToCartInput = z.output<typeof addToCartInput>;

type CartRow = typeof carts.$inferSelect;

export interface CartState {
  cart: CartRow;
  profile: Profile;
  restaurant: Restaurant | null;
  lines: { dish: Dish; quantity: number }[];
}

// ---------- Reading ----------

async function findOpenCart(db: Db, userId: string): Promise<CartRow | undefined> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "open")));
  return cart;
}

export async function loadCart(db: Db, cart: CartRow): Promise<CartState> {
  const profile = await getProfile(db, cart.userId);
  const lines = await db
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(dishes.id));
  const [restaurant] = cart.restaurantId
    ? await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId))
    : [];
  return { cart, profile, restaurant: restaurant ?? null, lines };
}

/** Limits the user mentioned in chat, which stay in force until this cart is ordered. */
export async function openCartLimits(ctx: Ctx): Promise<FoodLimits[]> {
  const cart = await findOpenCart(ctx.db, ctx.userId);
  return cart ? [chatLimits(cart)] : [];
}

/** Limits said in chat for this cart, such as "no peanuts today". Group orders check them too. */
export function chatLimits(cart: CartRow): FoodLimits {
  return { diet: cart.extraDiet ?? undefined, allergens: cart.extraAllergens };
}

export async function viewCart(ctx: Ctx) {
  const cart = await findOpenCart(ctx.db, ctx.userId);
  if (!cart) return emptyCart(await getProfile(ctx.db, ctx.userId));
  return showCart(await loadCart(ctx.db, cart));
}

// ---------- Changing ----------

export async function addToCart(ctx: Ctx, input: AddToCartInput) {
  const removed = await saveChatLimits(ctx, input);

  // One transaction, so a refused swap leaves the cart exactly as it was.
  const state = await ctx.db.transaction(async (tx) => {
    const cart = await lockOpenCart(tx, ctx.userId);
    const profile = await getProfile(tx, ctx.userId);
    const dishId = input.dish_id.toUpperCase();

    const [found] = await tx
      .select({ dish: dishes, restaurant: restaurants })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(eq(dishes.id, dishId));
    if (!found) {
      throw new Refusal(
        "DISH_NOT_FOUND",
        `There is no dish with the id ${input.dish_id}.`,
        "Use a dish id from search_restaurants or get_menu.",
      );
    }

    // Taking a dish out is always allowed, even if the restaurant has closed.
    if (input.mode === "set" && input.quantity === 0) {
      await removeItem(tx, cart.id, dishId);
      return loadCart(tx, await forgetRestaurantIfEmpty(tx, cart));
    }

    if (input.start_new_cart) await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));

    let quantity = input.quantity ?? 1;
    if (input.replace_dish_id) {
      const oldId = input.replace_dish_id.toUpperCase();
      const old = await removeItem(tx, cart.id, oldId);
      quantity = input.quantity ?? old;
      if (input.milder) await checkMilder(tx, oldId, found.dish);
    }
    if (quantity < 1) {
      throw new Refusal(
        "INVALID_INPUT",
        "The quantity must be at least 1.",
        "To remove a dish, use mode 'set' with quantity 0.",
      );
    }

    checkRestaurant(found.restaurant, profile);
    const verdict = checkDish(found.dish, profile, chatLimits(cart));
    if (!verdict.allowed) {
      throw new Refusal(
        verdict.code,
        verdict.message,
        "Offer a different dish from search_restaurants. Do not retry this one.",
      );
    }

    const items = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    if (items.length > 0 && cart.restaurantId !== found.restaurant.id) {
      throw new Refusal(
        "DIFFERENT_RESTAURANT",
        "The cart has dishes from another restaurant, and one order comes from one restaurant.",
        "Ask the user whether to empty the cart. If yes, retry with start_new_cart: true.",
      );
    }

    const current = items.find((item) => item.dishId === dishId)?.quantity ?? 0;
    const newQuantity = input.mode === "set" ? quantity : current + quantity;
    if (newQuantity > settings.order.maxQuantity) {
      throw new Refusal(
        "TOO_MANY",
        `One order can have at most ${settings.order.maxQuantity} of a dish.`,
        "Ask the user for a smaller number.",
      );
    }

    await tx
      .insert(cartItems)
      .values({ cartId: cart.id, dishId, quantity: newQuantity })
      .onConflictDoUpdate({
        target: [cartItems.cartId, cartItems.dishId],
        set: { quantity: newQuantity },
      });
    const [updated] = await tx
      .update(carts)
      .set({ restaurantId: found.restaurant.id })
      .where(eq(carts.id, cart.id))
      .returning();
    return loadCart(tx, updated!);
  });

  return { ...showCart(state), ...(removed.length > 0 && { removed_for_new_limits: removed }) };
}

/**
 * Saves "no peanuts" before anything else happens. It is a separate transaction
 * on purpose: if the dish is then refused, the limit must still be remembered.
 * Dishes already in the cart that break the new limit are taken out and reported.
 */
async function saveChatLimits(ctx: Ctx, input: AddToCartInput): Promise<string[]> {
  if (!input.diet && !input.avoid_allergens?.length) return [];

  return ctx.db.transaction(async (tx) => {
    const cart = await lockOpenCart(tx, ctx.userId);
    const [updated] = await tx
      .update(carts)
      .set({
        extraDiet: input.diet ? stricterDiet(input.diet, cart.extraDiet ?? "nonveg") : cart.extraDiet,
        extraAllergens: [...new Set([...cart.extraAllergens, ...(input.avoid_allergens ?? [])])],
      })
      .where(eq(carts.id, cart.id))
      .returning();

    const { profile, lines } = await loadCart(tx, updated!);
    const removed: string[] = [];
    for (const { dish } of lines) {
      const verdict = checkDish(dish, profile, chatLimits(updated!));
      if (!verdict.allowed) {
        await removeItem(tx, cart.id, dish.id);
        removed.push(verdict.message);
      }
    }
    if (removed.length > 0) await forgetRestaurantIfEmpty(tx, updated!);
    return removed;
  });
}

/** Gets or creates the open cart and locks it, so two requests cannot edit it at once. */
async function lockOpenCart(tx: Db, userId: string): Promise<CartRow> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "open")))
    .for("update");
  return cart!;
}

/** Returns the quantity that was removed. */
/** "Swap it for something less spicy" means a lower spice level, not the same one. */
async function checkMilder(tx: Db, oldId: string, next: Dish) {
  const [old] = await tx.select().from(dishes).where(eq(dishes.id, oldId));
  if (!old || next.spiceLevel < old.spiceLevel) return;
  if (old.spiceLevel === 0) {
    throw new Refusal(
      "NOT_MILDER",
      `${old.name} is already not spicy at all, so nothing is milder.`,
      "Tell the user, and keep the dish unless they want something else.",
    );
  }
  throw new Refusal(
    "NOT_MILDER",
    `${next.name} has spice level ${next.spiceLevel} and ${old.name} has ${old.spiceLevel}, so it is not milder.`,
    `Call search_restaurants with max_spice ${old.spiceLevel - 1} and swap in a dish from that, or tell the user nothing milder fits.`,
  );
}

async function removeItem(tx: Db, cartId: string, dishId: string): Promise<number> {
  const [item] = await tx
    .delete(cartItems)
    .where(and(eq(cartItems.cartId, cartId), eq(cartItems.dishId, dishId)))
    .returning();
  if (!item) {
    throw new Refusal(
      "NOT_IN_CART",
      `${dishId} is not in the cart.`,
      "Call view_cart to see what is in it.",
    );
  }
  return item.quantity;
}

async function forgetRestaurantIfEmpty(tx: Db, cart: CartRow): Promise<CartRow> {
  const [left] = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id)).limit(1);
  if (left) return cart;
  const [updated] = await tx
    .update(carts)
    .set({ restaurantId: null })
    .where(eq(carts.id, cart.id))
    .returning();
  return updated!;
}

// ---------- Checks shared with ordering ----------

export function checkRestaurant(restaurant: Restaurant, profile: Profile) {
  if (!restaurant.isOpen) {
    throw new Refusal(
      "RESTAURANT_CLOSED",
      `${restaurant.name} is not taking orders right now.`,
      "Offer a different restaurant from search_restaurants.",
    );
  }
  if (restaurant.city !== profile.city) {
    throw new Refusal(
      "OUT_OF_AREA",
      `${restaurant.name} is in ${restaurant.city}, but the user is in ${profile.city}.`,
      "Offer a restaurant from search_restaurants, which only shows the user's city.",
    );
  }
}

/** Runs every rule on the whole cart. Preview and place_order both call this. */
export function checkCart({ cart, profile, restaurant, lines }: CartState) {
  if (!restaurant || lines.length === 0) {
    throw new Refusal("EMPTY_CART", "The cart is empty.", "Add a dish with add_to_cart first.");
  }
  checkRestaurant(restaurant, profile);

  const warnings = new Set<string>();
  for (const { dish } of lines) {
    const verdict = checkDish(dish, profile, chatLimits(cart));
    if (!verdict.allowed) {
      throw new Refusal(
        verdict.code,
        verdict.message,
        "Remove this dish with mode 'set' and quantity 0, then preview again.",
      );
    }
    for (const warning of verdict.warnings) warnings.add(warning);
  }
  return {
    restaurant,
    totalPaise: totalOf(lines),
    eta: etaMinutes(lines.map((line) => line.dish.prepMinutes), restaurant, profile),
    warnings: [...warnings],
  };
}

/**
 * A short code for exactly what the user saw in the preview. If a dish, quantity,
 * price or address changes, the code changes too.
 */
export function fingerprint({ profile, restaurant, lines }: CartState): string {
  const content = {
    restaurant: restaurant?.id,
    items: lines.map(({ dish, quantity }) => [dish.id, quantity, dish.pricePaise]),
    deliverTo: [profile.address, profile.lat, profile.lng],
  };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

function totalOf(lines: CartState["lines"]): number {
  return lines.reduce((sum, { dish, quantity }) => sum + dish.pricePaise * quantity, 0);
}

// ---------- What clients see ----------

export function showCart(state: CartState) {
  const { cart, profile, restaurant, lines } = state;
  const totalPaise = totalOf(lines);
  return {
    restaurant: restaurant && { restaurant_id: restaurant.id, name: restaurant.name },
    items: lines.map(({ dish, quantity }) => ({
      dish_id: dish.id,
      name: dish.name,
      quantity,
      unit_price: dish.pricePaise / 100,
      line_total: (dish.pricePaise * quantity) / 100,
      spice_level: dish.spiceLevel,
      listed_allergens: dish.allergens,
    })),
    total: totalPaise / 100,
    budget: profile.budgetPaise === null ? null : profile.budgetPaise / 100,
    over_budget: profile.budgetPaise !== null && totalPaise > profile.budgetPaise,
    limits_in_force: {
      diet: stricterDiet(profile.diet, cart.extraDiet ?? "nonveg"),
      allergens: [...new Set([...profile.allergens, ...cart.extraAllergens])],
    },
  };
}

function emptyCart(profile: Profile) {
  return {
    restaurant: null,
    items: [],
    total: 0,
    budget: profile.budgetPaise === null ? null : profile.budgetPaise / 100,
    over_budget: false,
    limits_in_force: { diet: profile.diet, allergens: profile.allergens },
  };
}

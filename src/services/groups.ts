import { randomBytes } from "node:crypto";
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { carts, dishes, groupMembers, groupPicks, groups, restaurants } from "../db/schema";
import { checkDish, type FoodLimits } from "../domain/rules";
import { settings } from "../settings";
import { getProfile } from "./accounts";
import { addToCart, addToCartInput, chatLimits } from "./cart";
import { showDish, showRestaurant, type Dish } from "./catalogue";
import type { Ctx } from "./context";
import { orderOfCart } from "./orders";
import { Refusal } from "./refusal";

/*
 * Group orders. The host shares a link; friends join with a name and pick
 * dishes from the host's restaurant. A pick must suit the friend's own diet
 * and allergies AND the host's, because it ends up in the host's cart and the
 * host's delivery bag. Picks wait in the group until the host adds them, and
 * then go through addToCart like any other dish, so every cart rule still
 * applies. The host previews, says yes and places one order as usual.
 */

const personName = z.string().trim().min(1, "Please give a name.").max(settings.group.nameLength);
export const startGroupInput = z.object({ host_name: personName });
export const joinGroupInput = z.object({ name: personName });
export const pickInput = z.object({
  dish_id: z.string().trim(),
  quantity: z.number().int().min(0).max(settings.order.maxQuantity).describe("0 removes the pick"),
});
export const groupCode = z.string().trim().regex(/^[\w-]{6,40}$/, "That is not a group link.");

type GroupRow = typeof groups.$inferSelect;
export type GroupStatus = "open" | "ordered" | "closed" | "expired";

// ---------- Starting and joining ----------

/** Starts a group for the host's current cart, or reopens the one it already has. */
export async function startGroup(ctx: Ctx, input: z.output<typeof startGroupInput>) {
  const [cart] = await ctx.db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, ctx.userId), eq(carts.status, "open")));
  if (!cart?.restaurantId) {
    throw new Refusal(
      "EMPTY_CART",
      "Add a dish to your cart first, so your friends know which restaurant you are ordering from.",
      "Add one dish, then start the group order.",
    );
  }

  const expiresAt = new Date(ctx.now.getTime() + settings.group.hours * 3_600_000);
  const [existing] = await ctx.db.select().from(groups).where(eq(groups.cartId, cart.id));
  if (existing) {
    if (existing.restaurantId !== cart.restaurantId) {
      // The host changed restaurant. Picks from the old menu can no longer be added.
      await ctx.db
        .delete(groupPicks)
        .where(and(eq(groupPicks.groupId, existing.id), isNull(groupPicks.addedToCartAt)));
    }
    await ctx.db
      .update(groups)
      .set({ hostName: input.host_name, restaurantId: cart.restaurantId, expiresAt, closedAt: null })
      .where(eq(groups.id, existing.id));
    return viewGroup(ctx, existing.code);
  }

  const code = randomBytes(9).toString("base64url");
  await ctx.db.insert(groups).values({
    code,
    hostId: ctx.userId,
    cartId: cart.id,
    restaurantId: cart.restaurantId,
    hostName: input.host_name,
    expiresAt,
  });
  return viewGroup(ctx, code);
}

/** The host's group for their current cart, if it is still taking picks. */
export async function myGroup(ctx: Ctx) {
  const [row] = await ctx.db
    .select({ group: groups })
    .from(groups)
    .innerJoin(carts, eq(groups.cartId, carts.id))
    .where(and(eq(groups.hostId, ctx.userId), eq(carts.status, "open")));
  if (!row || (await statusOf(ctx, row.group)) !== "open") return { group: null };
  return { group: await viewGroup(ctx, row.group.code) };
}

export async function joinGroup(ctx: Ctx, code: string, input: z.output<typeof joinGroupInput>) {
  const group = await findGroup(ctx.db, code);
  await requireOpen(ctx, group);
  if (group.hostId === ctx.userId) return viewGroup(ctx, code);

  const [member] = await ctx.db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, ctx.userId)));
  if (!member) {
    const [counted] = await ctx.db
      .select({ members: count() })
      .from(groupMembers)
      .where(eq(groupMembers.groupId, group.id));
    if ((counted?.members ?? 0) >= settings.group.maxMembers) {
      throw new Refusal(
        "GROUP_FULL",
        `This group already has ${settings.group.maxMembers} people, the most one order can take.`,
        "Ask the host to start a second group.",
      );
    }
  }
  await ctx.db
    .insert(groupMembers)
    .values({ groupId: group.id, userId: ctx.userId, name: input.name })
    .onConflictDoUpdate({ target: [groupMembers.groupId, groupMembers.userId], set: { name: input.name } });
  return viewGroup(ctx, code);
}

// ---------- Picking ----------

/** Sets how many of a dish a friend wants. 0 takes it out. */
export async function pickDish(ctx: Ctx, code: string, input: z.output<typeof pickInput>) {
  const group = await findGroup(ctx.db, code);
  await requireOpen(ctx, group);
  if (group.hostId === ctx.userId) {
    throw new Refusal(
      "HOST_USES_OWN_CART",
      "You are the host, so add your own dishes to your cart as usual.",
      "Use Browse or Ask Genie.",
    );
  }
  await requireMember(ctx, group);

  const dishId = input.dish_id.toUpperCase();
  const [pick] = await ctx.db
    .select()
    .from(groupPicks)
    .where(and(eq(groupPicks.groupId, group.id), eq(groupPicks.userId, ctx.userId), eq(groupPicks.dishId, dishId)));
  if (pick?.addedToCartAt) {
    throw new Refusal(
      "PICK_IN_CART",
      `${group.hostName} has already added this to the order, so only they can change it now.`,
      "Ask the host to change it.",
    );
  }
  if (input.quantity === 0) {
    if (pick) await ctx.db.delete(groupPicks).where(eq(groupPicks.id, pick.id));
    return viewGroup(ctx, code);
  }

  const [found] = await ctx.db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId));
  if (!found) {
    throw new Refusal("DISH_NOT_FOUND", `There is no dish with the id ${input.dish_id}.`, "Pick a dish from the menu.");
  }
  if (found.restaurant.id !== group.restaurantId) {
    throw new Refusal(
      "DIFFERENT_RESTAURANT",
      `This group is ordering from one restaurant, and ${found.dish.name} is from another.`,
      "Pick a dish from the group's menu.",
    );
  }
  if (!found.restaurant.isOpen) {
    throw new Refusal("RESTAURANT_CLOSED", `${found.restaurant.name} is not taking orders right now.`, "Ask the host.");
  }
  await checkForBoth(ctx, group, found.dish);

  await ctx.db
    .insert(groupPicks)
    .values({ groupId: group.id, userId: ctx.userId, dishId, quantity: input.quantity })
    .onConflictDoUpdate({
      target: [groupPicks.groupId, groupPicks.userId, groupPicks.dishId],
      set: { quantity: input.quantity },
    });
  return viewGroup(ctx, code);
}

/**
 * A pick must suit the person who eats it and the host who receives the order.
 * Both are checked by the same rules as every cart, here and again when added.
 */
async function checkForBoth(ctx: Ctx, group: GroupRow, dish: Dish) {
  const own = checkDish(dish, await getProfile(ctx.db, ctx.userId));
  if (!own.allowed) throw new Refusal(own.code, own.message, "Pick a different dish.");
  const host = checkDish(dish, ...(await hostLimits(ctx.db, group)));
  if (!host.allowed) {
    throw new Refusal(
      host.code,
      `This goes in ${group.hostName}'s order, and ${lowerFirst(host.message)}`,
      "Pick a different dish.",
    );
  }
}

async function hostLimits(db: Db, group: GroupRow): Promise<FoodLimits[]> {
  const [cart] = await db.select().from(carts).where(eq(carts.id, group.cartId));
  return [await getProfile(db, group.hostId), chatLimits(cart!)];
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

// ---------- The host's side ----------

/**
 * Adds every waiting pick to the host's cart through addToCart, so each one
 * passes the same checks as a dish the host added. The friend's own limits are
 * checked once more too, in case they changed since picking.
 */
export async function addPicksToCart(ctx: Ctx, code: string) {
  const group = await findGroup(ctx.db, code);
  requireHost(ctx, group);
  await requireOpen(ctx, group);

  const waiting = await ctx.db
    .select({ pick: groupPicks, dish: dishes, member: groupMembers })
    .from(groupPicks)
    .innerJoin(dishes, eq(groupPicks.dishId, dishes.id))
    .innerJoin(
      groupMembers,
      and(eq(groupPicks.groupId, groupMembers.groupId), eq(groupPicks.userId, groupMembers.userId)),
    )
    .where(and(eq(groupPicks.groupId, group.id), isNull(groupPicks.addedToCartAt)))
    .orderBy(asc(groupMembers.joinedAt), asc(dishes.id));

  let added = 0;
  const refused: { name: string; dish: string; reason: string }[] = [];
  for (const { pick, dish, member } of waiting) {
    try {
      const own = checkDish(dish, await getProfile(ctx.db, pick.userId));
      if (!own.allowed) throw new Refusal(own.code, own.message, "");
      await addToCart(ctx, addToCartInput.parse({ dish_id: dish.id, quantity: pick.quantity, mode: "add" }));
      await ctx.db.update(groupPicks).set({ addedToCartAt: ctx.now }).where(eq(groupPicks.id, pick.id));
      added++;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      refused.push({ name: member.name, dish: dish.name, reason: error.message });
    }
  }
  return { added, refused, group: await viewGroup(ctx, code) };
}

export async function closeGroup(ctx: Ctx, code: string) {
  const group = await findGroup(ctx.db, code);
  requireHost(ctx, group);
  await ctx.db.update(groups).set({ closedAt: ctx.now }).where(eq(groups.id, group.id));
  return viewGroup(ctx, code);
}

// ---------- Reading ----------

/** What a friend sees before logging in: who invited them, and from where. The code is the secret. */
export async function invitePreview(db: Db, code: string) {
  const group = await findGroup(db, code);
  const [restaurant] = await db.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, group.restaurantId));
  const status = await statusOf({ db, userId: group.hostId, now: new Date() }, group);
  return { host_name: group.hostName, restaurant_name: restaurant!.name, status };
}

/**
 * What the group looks like to the person asking. Someone who has the link but
 * has not joined sees only the restaurant and the host's name.
 */
export async function viewGroup(ctx: Ctx, code: string) {
  const group = await findGroup(ctx.db, code);
  const status = await statusOf(ctx, group);
  const [restaurant] = await ctx.db.select().from(restaurants).where(eq(restaurants.id, group.restaurantId));
  const members = await ctx.db
    .select()
    .from(groupMembers)
    .where(eq(groupMembers.groupId, group.id))
    .orderBy(asc(groupMembers.joinedAt));
  const role = group.hostId === ctx.userId ? "host" : members.some((m) => m.userId === ctx.userId) ? "member" : "visitor";

  const base = {
    code: group.code,
    status,
    role,
    host_name: group.hostName,
    restaurant: showRestaurant(restaurant!),
    expires_at: group.expiresAt.toISOString(),
  };
  if (role === "visitor") return { ...base, members: [], waiting_picks: 0, order: null, menu: null };

  const picks = await ctx.db
    .select({ pick: groupPicks, dish: dishes })
    .from(groupPicks)
    .innerJoin(dishes, eq(groupPicks.dishId, dishes.id))
    .where(eq(groupPicks.groupId, group.id))
    .orderBy(asc(dishes.id));

  const shownMembers = members.map((member) => {
    const mine = picks.filter(({ pick }) => pick.userId === member.userId);
    return {
      name: member.name,
      you: member.userId === ctx.userId,
      picks: mine.map(({ pick, dish }) => ({
        dish_id: dish.id,
        name: dish.name,
        quantity: pick.quantity,
        line_total: (dish.pricePaise * pick.quantity) / 100,
        in_cart: pick.addedToCartAt !== null,
      })),
      subtotal: mine.reduce((sum, { pick, dish }) => sum + dish.pricePaise * pick.quantity, 0) / 100,
    };
  });

  return {
    ...base,
    members: shownMembers,
    waiting_picks: picks.filter(({ pick }) => pick.addedToCartAt === null).length,
    order: status === "ordered" ? await orderOfCart(ctx, group.cartId) : null,
    menu: role === "member" && status === "open" ? await menuFor(ctx, group) : null,
  };
}

/** The group's menu for one friend: only dishes that suit them and the host. */
async function menuFor(ctx: Ctx, group: GroupRow) {
  const own = await getProfile(ctx.db, ctx.userId);
  const host = await hostLimits(ctx.db, group);
  const rows = await ctx.db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, group.restaurantId))
    .orderBy(asc(dishes.id));
  const shown = [];
  let hidden = 0;
  for (const dish of rows) {
    const verdict = checkDish(dish, own, ...host);
    if (verdict.allowed) shown.push({ ...showDish(dish), warnings: verdict.warnings });
    else hidden++;
  }
  return { dishes: shown, hidden };
}

async function findGroup(db: Db, code: string): Promise<GroupRow> {
  const [group] = await db.select().from(groups).where(eq(groups.code, code));
  if (!group) {
    throw new Refusal("GROUP_NOT_FOUND", "This group link does not work.", "Ask the host to send the link again.");
  }
  return group;
}

async function statusOf(ctx: Ctx, group: GroupRow): Promise<GroupStatus> {
  const [cart] = await ctx.db.select({ status: carts.status }).from(carts).where(eq(carts.id, group.cartId));
  if (cart?.status === "ordered") return "ordered";
  if (group.closedAt) return "closed";
  if (group.expiresAt <= ctx.now) return "expired";
  return "open";
}

const CLOSED_MESSAGES: Record<Exclude<GroupStatus, "open">, string> = {
  ordered: "The host has already placed this order.",
  closed: "The host has ended this group order.",
  expired: "This group link has expired.",
};

async function requireOpen(ctx: Ctx, group: GroupRow) {
  const status = await statusOf(ctx, group);
  if (status !== "open") throw new Refusal("GROUP_CLOSED", CLOSED_MESSAGES[status], "Ask the host to start a new group.");
}

async function requireMember(ctx: Ctx, group: GroupRow) {
  const [member] = await ctx.db
    .select()
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, group.id), eq(groupMembers.userId, ctx.userId)));
  if (!member) throw new Refusal("NOT_IN_GROUP", "Join the group with your name first.", "Join, then pick dishes.");
}

function requireHost(ctx: Ctx, group: GroupRow) {
  if (group.hostId !== ctx.userId) {
    throw new Refusal("HOST_ONLY", `Only ${group.hostName}, the host, can do this.`, "Ask the host.");
  }
}

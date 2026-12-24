import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, sum } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client";
import { carts, confirmations, orderEvents, orderItems, orders, restaurants } from "../db/schema";
import { parseAllergies } from "../domain/allergens";
import { rupees } from "../domain/money";
import { settings } from "../settings";
import type { Profile } from "./accounts";
import { checkCart, fingerprint, loadCart, showCart, type CartState } from "./cart";
import type { Ctx } from "./context";
import { Refusal } from "./refusal";

export const placeOrderInput = z.object({
  confirmation_id: z.string().trim().min(1).describe("From preview_order, after the user said yes"),
  second_code: z.string().trim().optional()
    .describe("Only for orders above ₹2,000. place_order gives it to you when it asks for a second yes"),
});

export const orderIdInput = z.object({
  order_id: z.uuid().optional().describe("Leave out for the latest order"),
});

type OrderRow = typeof orders.$inferSelect;
export type OrderStatus = keyof typeof settings.order.timelineSeconds;

// ---------- Preview ----------

/** Shows the bill and creates the only thing that can turn this cart into an order. */
export async function previewOrder(ctx: Ctx) {
  const state = await openCart(ctx.db, ctx.userId);
  const { totalPaise, eta, warnings } = checkCart(state);

  const id = `cnf_${randomBytes(18).toString("base64url")}`;
  const expiresAt = new Date(ctx.now.getTime() + settings.order.confirmationMinutes * 60_000);
  await ctx.db.insert(confirmations).values({
    id,
    userId: ctx.userId,
    cartId: state.cart.id,
    cartFingerprint: fingerprint(state),
    totalPaise,
    expiresAt,
  });

  return {
    ...showCart(state),
    deliver_to: state.profile.address,
    eta_minutes: eta,
    warnings: [...warnings, ...budgetNotice(totalPaise, state.profile), ...allergyNotice(state)],
    needs_second_yes: limitsCrossed(totalPaise).map((limit) => limit.message),
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    next_step: "Show this to the user and wait for a clear yes. Only then call place_order.",
  };
}

/** We say "not listed" and never "free from", because the menu does not verify absence. */
function allergyNotice({ profile, cart }: CartState): string[] {
  const { tracked } = parseAllergies([...profile.allergens, ...cart.extraAllergens]);
  if (tracked.length === 0) return [];
  const names = tracked.map((name) => name.replace("_", " ")).join(", ");
  return [`${names}: not listed in these dishes. The menu does not cover traces or shared kitchens.`];
}

/**
 * Over budget is said on the bill, so the user's yes already covers it. Asking a
 * second time is kept for orders above ₹2,000, as the brief asks. Decided on 24 Dec:
 * a second yes for every overspend added friction the brief does not ask for.
 */
function budgetNotice(totalPaise: number, profile: Profile): string[] {
  if (profile.budgetPaise === null || totalPaise <= profile.budgetPaise) return [];
  const over = rupees((totalPaise - profile.budgetPaise) / 100);
  return [`This order is ${over} over the ${rupees(profile.budgetPaise / 100)} budget.`];
}

function limitsCrossed(totalPaise: number) {
  const crossed: { code: "HIGH_VALUE"; message: string }[] = [];
  if (totalPaise > settings.order.highValuePaise) {
    crossed.push({
      code: "HIGH_VALUE",
      message: `Orders above ${rupees(settings.order.highValuePaise / 100)} need a second yes.`,
    });
  }
  return crossed;
}

// ---------- Place ----------

/**
 * The only function that creates an order.
 *
 * It locks the confirmation and the cart, repeats every check, and writes the
 * order, all in one transaction. A refusal is returned from the transaction
 * rather than thrown inside it, because throwing would also undo the second code.
 */
export async function placeOrder(ctx: Ctx, input: z.output<typeof placeOrderInput>) {
  const result = await ctx.db.transaction(async (tx) => {
    const [confirmation] = await tx
      .select()
      .from(confirmations)
      .where(and(eq(confirmations.id, input.confirmation_id), eq(confirmations.userId, ctx.userId)))
      .for("update");
    if (!confirmation) {
      return new Refusal(
        "CONFIRMATION_INVALID",
        "This confirmation id does not exist.",
        "Call preview_order, show the user the result, and use the id it returns.",
      );
    }

    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, confirmation.cartId))
      .for("update");
    if (cart!.status === "ordered") {
      const existing = await orderFromCart(tx, cart!.id);
      return new Refusal(
        "ALREADY_PLACED",
        "This order was already placed. Nothing was ordered twice.",
        "Tell the user their order is on its way. Do not order again.",
        existing && { order: await showOrder({ ...ctx, db: tx }, existing) },
      );
    }

    if (confirmation.expiresAt <= ctx.now) {
      return new Refusal(
        "CONFIRMATION_EXPIRED",
        "This confirmation has expired.",
        "Call preview_order again and ask the user to confirm the new preview.",
      );
    }

    const state = await loadCart(tx, cart!);
    let checked;
    try {
      checked = checkCart(state);
    } catch (error) {
      if (error instanceof Refusal) return error;
      throw error;
    }
    if (fingerprint(state) !== confirmation.cartFingerprint) {
      return new Refusal(
        "CART_CHANGED",
        "The cart, a price or the address changed after the preview.",
        "Call preview_order again and ask the user to confirm the new preview.",
      );
    }

    const crossed = limitsCrossed(checked.totalPaise);
    if (crossed.length > 0) {
      const correct = confirmation.secondCode !== null && input.second_code === confirmation.secondCode;
      if (!correct) {
        const code = confirmation.secondCode ?? `yes2_${randomBytes(9).toString("base64url")}`;
        await tx
          .update(confirmations)
          .set({ secondCode: code })
          .where(eq(confirmations.id, confirmation.id));
        return new Refusal(
          "SECOND_YES_NEEDED",
          crossed.map((limit) => limit.message).join(" "),
          "Tell the user this and ask again. After a second yes, retry with this second_code.",
          { reasons: crossed.map((limit) => limit.code), second_code: code },
        );
      }
    }

    return createOrder(tx, ctx, state, checked, confirmation.id);
  });

  if (result instanceof Refusal) throw result;
  return showOrder(ctx, result);
}

async function createOrder(
  tx: Db,
  ctx: Ctx,
  state: CartState,
  checked: ReturnType<typeof checkCart>,
  confirmationId: string,
): Promise<OrderRow> {
  const [order] = await tx
    .insert(orders)
    .values({
      userId: ctx.userId,
      restaurantId: checked.restaurant.id,
      confirmationId,
      totalPaise: checked.totalPaise,
      address: state.profile.address,
      etaMinutes: checked.eta,
      createdAt: ctx.now,
    })
    .returning();

  await tx.insert(orderItems).values(
    state.lines.map(({ dish, quantity }) => ({
      orderId: order!.id,
      dishId: dish.id,
      name: dish.name,
      pricePaise: dish.pricePaise,
      quantity,
    })),
  );
  await tx.insert(orderEvents).values(
    Object.entries(settings.order.timelineSeconds).map(([status, seconds]) => ({
      orderId: order!.id,
      status: status as OrderStatus,
      effectiveAt: new Date(ctx.now.getTime() + seconds * 1000),
    })),
  );

  await tx.update(confirmations).set({ usedAt: ctx.now }).where(eq(confirmations.id, confirmationId));
  await tx.update(carts).set({ status: "ordered" }).where(eq(carts.id, state.cart.id));
  return order!;
}

/** The order placed from a cart, if there is one. A group order shows it to every member. */
export async function orderOfCart(ctx: Ctx, cartId: string) {
  const order = await orderFromCart(ctx.db, cartId);
  return order ? showOrder(ctx, order) : null;
}

// ---------- Track and cancel ----------

export async function trackOrder(ctx: Ctx, input: z.output<typeof orderIdInput>) {
  return showOrder(ctx, await findOrder(ctx.db, ctx.userId, input.order_id));
}

/** The user's latest orders, newest first, for the "My orders" page. */
export async function listOrders(ctx: Ctx, limit = 20) {
  const rows = await ctx.db
    .select()
    .from(orders)
    .where(eq(orders.userId, ctx.userId))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  return { orders: await Promise.all(rows.map((row) => showOrder(ctx, row))) };
}

export async function cancelOrder(ctx: Ctx, input: z.output<typeof orderIdInput>) {
  const order = await ctx.db.transaction(async (tx) => {
    const { id } = await findOrder(tx, ctx.userId, input.order_id);
    const [locked] = await tx.select().from(orders).where(eq(orders.id, id)).for("update");
    if (locked!.cancelledAt) return locked!; // cancelling twice is harmless

    const { status } = await showOrder({ ...ctx, db: tx }, locked!);
    if (status !== "PLACED" && status !== "ACCEPTED") {
      throw new Refusal(
        "TOO_LATE_TO_CANCEL",
        `The order is already ${status.toLowerCase().replaceAll("_", " ")}.`,
        "Tell the user it can no longer be cancelled, and offer to track it.",
      );
    }
    const [cancelled] = await tx
      .update(orders)
      .set({ cancelledAt: ctx.now })
      .where(eq(orders.id, id))
      .returning();
    return cancelled!;
  });
  return showOrder(ctx, order);
}

/** The dishes this user orders most, for "my usual". It is a plain count, not an AI's memory. */
export async function usualDishes(ctx: Ctx, limit = 3) {
  const times = sum(orderItems.quantity).mapWith(Number);
  return ctx.db
    .select({
      dish_id: orderItems.dishId,
      name: orderItems.name,
      restaurant: restaurants.name,
      times,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.userId, ctx.userId), isNull(orders.cancelledAt)))
    .groupBy(orderItems.dishId, orderItems.name, restaurants.name)
    .orderBy(desc(times), asc(orderItems.dishId))
    .limit(limit);
}

async function findOrder(db: Db, userId: string, orderId?: string): Promise<OrderRow> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.userId, userId), orderId ? eq(orders.id, orderId) : undefined))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  if (!order) {
    // The same answer for "does not exist" and "belongs to someone else", so ids
    // cannot be tested one by one.
    throw new Refusal(
      "ORDER_NOT_FOUND",
      "There is no such order.",
      "Leave out order_id to see the user's latest order.",
    );
  }
  return order;
}

async function orderFromCart(db: Db, cartId: string): Promise<OrderRow | undefined> {
  const [row] = await db
    .select({ order: orders })
    .from(orders)
    .innerJoin(confirmations, eq(orders.confirmationId, confirmations.id))
    .where(eq(confirmations.cartId, cartId));
  return row?.order;
}

async function openCart(db: Db, userId: string): Promise<CartState> {
  const [cart] = await db
    .select()
    .from(carts)
    .where(and(eq(carts.userId, userId), eq(carts.status, "open")));
  if (!cart) {
    throw new Refusal("EMPTY_CART", "The cart is empty.", "Add a dish with add_to_cart first.");
  }
  return loadCart(db, cart);
}

/** The current status is the latest planned one whose time has come, unless the user cancelled. */
async function showOrder(ctx: Ctx, order: OrderRow) {
  const events = await ctx.db
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, order.id))
    .orderBy(asc(orderEvents.effectiveAt));
  const items = await ctx.db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const [restaurant] = await ctx.db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, order.restaurantId));

  const until = order.cancelledAt ?? ctx.now;
  const reached = events.filter((event) => event.effectiveAt <= until);
  const status = order.cancelledAt ? ("CANCELLED" as const) : (reached.at(-1)?.status ?? "PLACED");
  const delivery = events.at(-1)!.effectiveAt.getTime();

  return {
    order_id: order.id,
    status,
    restaurant: { restaurant_id: restaurant!.id, name: restaurant!.name },
    items: items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      quantity: item.quantity,
      line_total: (item.pricePaise * item.quantity) / 100,
    })),
    total: order.totalPaise / 100,
    deliver_to: order.address,
    quoted_eta_minutes: order.etaMinutes,
    timeline: [
      ...reached.map((event) => ({ status: event.status as string, at: event.effectiveAt.toISOString() })),
      ...(order.cancelledAt ? [{ status: "CANCELLED", at: order.cancelledAt.toISOString() }] : []),
    ],
    // The simulator runs faster than real life, so this is separate from the quoted ETA.
    simulator_seconds_left: order.cancelledAt
      ? 0
      : Math.max(0, Math.ceil((delivery - ctx.now.getTime()) / 1000)),
  };
}

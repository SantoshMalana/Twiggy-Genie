import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { carts, orders } from "../src/db/schema";
import { viewCart } from "../src/services/cart";
import type { Ctx } from "../src/services/context";
import { placeOrder, previewOrder } from "../src/services/orders";
import { add } from "./actions";
import { newUser, serverDb } from "./helpers";

const place = (ctx: Ctx, confirmation_id: string) => placeOrder(ctx, { confirmation_id });

// The in-memory database has one connection, so it can never run two requests at
// once. These tests need a real server: set TEST_DATABASE_URL to run them.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("requests at the same moment", () => {
  let db: Db;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ db, close } = await serverDb(url!));
  }, 60_000);
  afterAll(() => close());

  const orderCount = async (userId: string) =>
    (await db.select().from(orders).where(eq(orders.userId, userId))).length;

  test("failure 1: ten place_order calls with one confirmation make one order", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(ctx);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => place(ctx, confirmation_id)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason.code).toBe("ALREADY_PLACED");
    expect(await orderCount(ctx.userId)).toBe(1);
  });

  test("two different confirmations for one cart still make one order", async () => {
    const ctx = await newUser(db);
    await add(ctx, { dish_id: "D0001" });
    const previews = await Promise.all([previewOrder(ctx), previewOrder(ctx)]);
    await Promise.allSettled(previews.map((p) => place(ctx, p.confirmation_id)));
    expect(await orderCount(ctx.userId)).toBe(1);
  });

  test("ten adds at once are all counted, in one cart", async () => {
    const ctx = await newUser(db);
    await Promise.all(Array.from({ length: 10 }, () => add(ctx, { dish_id: "D0001" })));
    expect((await viewCart(ctx)).items).toMatchObject([{ quantity: 10 }]);
    expect(await db.select().from(carts).where(eq(carts.userId, ctx.userId))).toHaveLength(1);
  });

  test("changing the cart while ordering never orders something the user did not see", async () => {
    for (let round = 0; round < 20; round++) {
      const ctx = await newUser(db);
      await add(ctx, { dish_id: "D0001" });
      const { confirmation_id } = await previewOrder(ctx);
      await Promise.allSettled([place(ctx, confirmation_id), add(ctx, { dish_id: "D0001" })]);
      const [order] = await db.select().from(orders).where(eq(orders.userId, ctx.userId));
      if (order) expect(order.totalPaise).toBe(34300);
    }
  });
});

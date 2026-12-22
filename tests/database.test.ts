import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { seed } from "../src/db/seed";

// A real Postgres running in memory, so these tests need no account or network.
let db: Db;

beforeAll(async () => {
  const memoryDb = drizzle(new PGlite({ extensions: { pg_trgm } }), { schema });
  await migrate(memoryDb, { migrationsFolder: "drizzle" });
  db = memoryDb;
  await seed(db);
}, 60_000);

let userNumber = 0;
async function newUserWithCart() {
  const email = `user${++userNumber}@example.com`;
  const [user] = await db.insert(schema.users).values({ email }).returning();
  const [cart] = await db
    .insert(schema.carts)
    .values({ userId: user!.id, restaurantId: "R001" })
    .returning();
  return { userId: user!.id, cartId: cart!.id };
}

function confirmation(id: string, userId: string, cartId: string) {
  const expiresAt = new Date(Date.now() + 600_000);
  return { id, userId, cartId, cartFingerprint: "abc", totalPaise: 34300, expiresAt };
}

function order(userId: string, confirmationId: string) {
  return {
    userId, confirmationId, restaurantId: "R001",
    totalPaise: 34300, address: "MG Road", etaMinutes: 30,
  };
}

/** Drizzle wraps database errors, so look at the original one for the rule's name. */
async function brokenRule(query: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await query;
  } catch (error) {
    return ((error as Error).cause as { constraint?: string }).constraint;
  }
  return undefined;
}

test("seeding keeps the dataset ids and stores money in paise", async () => {
  const [dish] = await db.select().from(schema.dishes).where(eq(schema.dishes.id, "D0001"));
  expect(dish).toMatchObject({ restaurantId: "R001", name: "Mysore Masala Dosa", pricePaise: 34300 });
});

test("seeding twice does not duplicate anything, and repairs changed rows", async () => {
  await db.update(schema.dishes).set({ pricePaise: 1 }).where(eq(schema.dishes.id, "D0001"));
  await seed(db);

  const [dishes] = await db.select({ n: count() }).from(schema.dishes);
  const [restaurants] = await db.select({ n: count() }).from(schema.restaurants);
  const [dish] = await db.select().from(schema.dishes).where(eq(schema.dishes.id, "D0001"));
  expect([restaurants!.n, dishes!.n, dish!.pricePaise]).toEqual([120, 3000, 34300]);
});

test("a user cannot have two open carts", async () => {
  const { userId } = await newUserWithCart();
  expect(await brokenRule(db.insert(schema.carts).values({ userId }))).toBe("one_open_cart_per_user");
});

test("quantity must be between 1 and 20", async () => {
  const { cartId } = await newUserWithCart();
  for (const quantity of [0, -1, 21]) {
    const insert = db.insert(schema.cartItems).values({ cartId, dishId: "D0001", quantity });
    expect(await brokenRule(insert)).toBe("quantity_1_to_20");
  }
});

test("one confirmation can never create two orders", async () => {
  const { userId, cartId } = await newUserWithCart();
  await db.insert(schema.confirmations).values(confirmation("once", userId, cartId));

  await db.insert(schema.orders).values(order(userId, "once"));
  expect(await brokenRule(db.insert(schema.orders).values(order(userId, "once")))).toBe(
    "one_order_per_confirmation",
  );
});

test("an order cannot use a made-up confirmation or another user's", async () => {
  const alice = await newUserWithCart();
  const bob = await newUserWithCart();
  await db.insert(schema.confirmations).values(confirmation("alice", alice.userId, alice.cartId));

  const madeUp = db.insert(schema.orders).values(order(bob.userId, "made-up"));
  const stolen = db.insert(schema.orders).values(order(bob.userId, "alice"));
  expect(await brokenRule(madeUp)).toMatch(/confirmation/);
  expect(await brokenRule(stolen)).toMatch(/confirmation/);
});

test("a confirmation cannot point at another user's cart", async () => {
  const alice = await newUserWithCart();
  const bob = await newUserWithCart();
  const insert = db.insert(schema.confirmations).values(confirmation("x", bob.userId, alice.cartId));
  expect(await brokenRule(insert)).toMatch(/cart/);
});

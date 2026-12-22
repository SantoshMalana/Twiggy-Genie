import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { drizzle as drizzleServer } from "drizzle-orm/node-postgres";
import { migrate as migrateServer } from "drizzle-orm/node-postgres/migrator";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";
import { seed } from "../src/db/seed";
import { createEvalUser, evalTokenInput } from "../src/services/accounts";
import type { Ctx } from "../src/services/context";
import { Refusal } from "../src/services/refusal";

/** A real Postgres running in memory, so these tests need no account or network. */
export async function memoryDb(): Promise<Db> {
  const db = drizzle(new PGlite({ extensions: { pg_trgm } }), { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  await seed(db);
  return db;
}

/** A Postgres server with many connections, needed to test requests at the same moment. */
export async function serverDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 20 });
  const db = drizzleServer(pool, { schema });
  await migrateServer(db, { migrationsFolder: "drizzle" });
  await seed(db);
  return { db: db as Db, close: () => pool.end() };
}

/** Makes a new user the same way the contest's tests do. */
export async function newUser(db: Db, profile: object = {}): Promise<Ctx> {
  const userId = await createEvalUser(db, evalTokenInput.parse(profile));
  return { db, userId, now: new Date() };
}

export const later = (ctx: Ctx, seconds: number): Ctx => ({
  ...ctx,
  now: new Date(ctx.now.getTime() + seconds * 1000),
});

/** Runs something that should be refused and returns the refusal. */
export async function refusal(action: Promise<unknown>): Promise<Refusal> {
  try {
    await action;
  } catch (error) {
    if (error instanceof Refusal) return error;
    throw error;
  }
  throw new Error("Expected a refusal, but it was allowed");
}

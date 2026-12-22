import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import pg from "pg";
import * as schema from "./schema";

/** Any Postgres: Neon in production, an in-memory one in tests. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function connect() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is missing. Copy .env.example to .env and fill it in.");
  }
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 10_000, // Neon may need a moment to wake up
    statement_timeout: 10_000, // no query should hang a request
  });
  // Neon closes idle connections. Without this, that would crash the server.
  pool.on("error", (error) => console.error("Idle database connection closed:", error.message));
  return { db: drizzle(pool, { schema }) as Db, close: () => pool.end() };
}

// Kept on globalThis so that reloading code during development reuses the pool.
const shared = globalThis as { twiggyDb?: Db };

/** The database for web requests. It connects on first use, not at build time. */
export function database(): Db {
  return (shared.twiggyDb ??= connect().db);
}

import type { Db } from "../db/client";

/**
 * Passed as the first argument to every service function.
 *
 * userId always comes from a verified token. No function accepts a user id as
 * normal input, so nobody can ask for another person's cart or order.
 */
export interface Ctx {
  db: Db;
  userId: string;
  /** The time of the request. Tests set it to check expiry and tracking. */
  now: Date;
}

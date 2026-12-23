import { beforeAll, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { messages } from "../src/db/schema";
import { logIn, signUp, signUpInput } from "../src/services/accounts";
import { aiLimitReached } from "../src/services/chat";
import { settings } from "../src/settings";
import { later, memoryDb, newUser, refusal } from "./helpers";

// Its own database: filling up the daily cap here must not affect other tests.
let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

test("after too many wrong passwords an email waits, then the right password works again", async () => {
  const email = "guess@example.com";
  await signUp(db, signUpInput.parse({ email, password: "the right one", diet: "veg", city: "Pune" }));
  const now = new Date();
  for (let i = 0; i < settings.login.maxFailures; i++) {
    expect((await refusal(logIn(db, { email, password: `guess ${i}` }, now))).code).toBe("WRONG_LOGIN");
  }
  // Locked, even with the right password, so guessing gains nothing.
  expect((await refusal(logIn(db, { email, password: "the right one" }, now))).code).toBe("TOO_MANY_ATTEMPTS");
  // An unknown email is treated the same, so the lock does not reveal who has an account.
  for (let i = 0; i <= settings.login.maxFailures; i++) await refusal(logIn(db, { email: "nobody@example.com", password: "x" }, now));
  expect((await refusal(logIn(db, { email: "nobody@example.com", password: "x" }, now))).code).toBe("TOO_MANY_ATTEMPTS");

  const afterWait = new Date(now.getTime() + (settings.login.windowMinutes * 60 + 1) * 1000);
  expect(await logIn(db, { email, password: "the right one" }, afterWait)).toBeTruthy();
});

test("the AI has a daily limit per user and one across everyone", async () => {
  const ctx = await newUser(db);
  expect(await aiLimitReached(ctx)).toBeNull();

  // Many different users, as anyone could create with the test-token endpoint.
  const crowd = await Promise.all(Array.from({ length: 50 }, () => newUser(db)));
  const rows = Array.from({ length: settings.agent.messagesPerDayForEveryone + 1 }, (_, i) => ({
    userId: crowd[i % crowd.length]!.userId,
    role: "user",
    parts: [{ type: "text", text: "hi" }],
    createdAt: ctx.now,
  }));
  for (let i = 0; i < rows.length; i += 500) await db.insert(messages).values(rows.slice(i, i + 500));
  expect(await aiLimitReached(ctx)).toBe("everyone");
  // A day later the count starts again.
  expect(await aiLimitReached(later(ctx, 24 * 3600 + 60))).toBeNull();
});

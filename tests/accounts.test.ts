import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { tokens, users } from "../src/db/schema";
import {
  createToken, evalTokenInput, getProfile, logIn, revokeToken, signUp, signUpInput, verifyToken,
} from "../src/services/accounts";
import { memoryDb, newUser, refusal } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

const asha = {
  email: "Asha@Example.com", password: "correct horse", diet: "veg",
  allergens: ["peanut"], city: "Bangalore", budget: 500,
};

describe("sign up and log in", () => {
  test("works, ignores letter case in the email, and never stores the password", async () => {
    const userId = await signUp(db, signUpInput.parse(asha));
    expect(await logIn(db, { email: "asha@example.com", password: "correct horse" })).toBe(userId);

    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await getProfile(db, userId)).toMatchObject({
      city: "Bengaluru", diet: "veg", budgetPaise: 50000, allergens: ["peanut"],
    });
  });

  test("a wrong password and an unknown email give the same answer", async () => {
    const wrong = await refusal(logIn(db, { email: "asha@example.com", password: "nope" }));
    const unknown = await refusal(logIn(db, { email: "nobody@example.com", password: "nope" }));
    expect(wrong.toJSON()).toEqual(unknown.toJSON());
  });

  test("an email can only be used once", async () => {
    expect((await refusal(signUp(db, signUpInput.parse(asha)))).code).toBe("EMAIL_TAKEN");
  });
});

describe("tokens", () => {
  test("only a hash is stored, and the token finds its owner", async () => {
    const { userId } = await newUser(db);
    const { token } = await createToken(db, userId, "mcp");
    const rows = await db.select().from(tokens).where(eq(tokens.userId, userId));
    expect(JSON.stringify(rows)).not.toContain(token);
    expect((await verifyToken(db, token))?.userId).toBe(userId);
  });

  test("expired, cancelled and made-up tokens are refused", async () => {
    const { userId } = await newUser(db);
    const { token, expiresAt } = await createToken(db, userId, "eval");
    expect(await verifyToken(db, token, expiresAt)).toBeUndefined();
    expect(await verifyToken(db, "twg_made_up")).toBeUndefined();
    await revokeToken(db, token);
    expect(await verifyToken(db, token)).toBeUndefined();
  });
});

describe("test users for the contest's automated tests", () => {
  test("the exact example from the brief works", async () => {
    const ctx = await newUser(db, { diet: "jain", allergens: ["peanut"], city: "Mumbai", budget: 500 });
    expect(await getProfile(db, ctx.userId)).toMatchObject({
      diet: "jain", allergens: ["peanut"], city: "Mumbai", budgetPaise: 50000,
    });
  });

  test.each([["non-veg", "nonveg"], ["NONVEG", "nonveg"], ["Vegetarian", "veg"], ["Eggetarian", "eggetarian"]])(
    "diet %s is read as %s", (typed, expected) => {
      expect(evalTokenInput.parse({ diet: typed }).diet).toBe(expected);
    },
  );

  test("every call makes a different user", async () => {
    expect((await newUser(db)).userId).not.toBe((await newUser(db)).userId);
  });

  test("an unknown city lists the valid ones", async () => {
    const no = await refusal(newUser(db, { city: "Kolkata" }));
    expect(no.code).toBe("UNKNOWN_CITY");
    expect(no.nextStep).toContain("Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune");
  });
});

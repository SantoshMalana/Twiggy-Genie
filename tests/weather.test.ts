import { beforeAll, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { weatherHint } from "../src/domain/weather";
import { weatherHere } from "../src/services/weather";
import { later, memoryDb, newUser } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

test("rain, heat and cold each suggest something, and a pleasant day just says so", () => {
  expect(weatherHint("Mumbai", { temperature: 27, code: 63 })).toMatchObject({ mood: "rain", text: "It's raining in Mumbai. Something hot?" });
  expect(weatherHint("Chennai", { temperature: 34.4, code: 0 })).toMatchObject({ mood: "hot", text: "It's 34°C in Chennai. Something cool and light?" });
  expect(weatherHint("Delhi", { temperature: 12, code: 3 })).toMatchObject({ mood: "cool" });
  expect(weatherHint("Pune", { temperature: 25, code: 1 })).toEqual({ mood: "mild", text: "A pleasant 25°C in Pune." });
});

test("the weather is asked for where the user is, kept for 30 minutes, and a failure shows nothing", async () => {
  const ctx = await newUser(db, { city: "Hyderabad" });
  const asked: string[] = [];
  const answer = (temperature: number) =>
    (async (url: string) => {
      asked.push(url);
      return Response.json({ current: { temperature_2m: temperature, weather_code: 0 } });
    }) as unknown as typeof fetch;

  expect(await weatherHere(ctx, answer(35))).toMatchObject({ mood: "hot" });
  expect(asked[0]).toMatch(/latitude=17\.\d+&longitude=78\.\d+/);
  expect(await weatherHere(later(ctx, 60), answer(10))).toMatchObject({ mood: "hot" }); // still the kept answer
  expect(await weatherHere(later(ctx, 31 * 60), answer(10))).toMatchObject({ mood: "cool" });
  expect(asked).toHaveLength(2);

  const other = await newUser(db, { city: "Pune" });
  const down = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
  const broken = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  expect(await weatherHere(other, down)).toBeNull();
  expect(await weatherHere(other, broken)).toBeNull();
});

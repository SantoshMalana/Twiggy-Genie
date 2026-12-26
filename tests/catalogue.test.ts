import { beforeAll, describe, expect, test } from "vitest";
import type { Db } from "../src/db/client";
import { cuisinesNearby, getMenu } from "../src/services/catalogue";
import { search } from "./actions";
import { memoryDb, newUser, refusal } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await memoryDb();
}, 60_000);

describe("search", () => {
  test("sample intent 1: spicy veg under 300, no peanut, within 30 minutes", async () => {
    const ctx = await newUser(db, { diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
    const result = await search(ctx, { min_spice: 3, max_price: 300, max_eta_minutes: 30, limit: 10 });

    expect(result.total_dishes).toBe(5);
    for (const dish of result.restaurants.flatMap((r) => r.dishes)) {
      expect(dish.type).toBe("veg");
      expect(dish.listed_allergens).not.toContain("peanut");
      expect(dish.spice_level).toBeGreaterThanOrEqual(3);
      expect(dish.price).toBeLessThanOrEqual(300);
      expect(dish.eta_minutes).toBeLessThanOrEqual(30);
    }
  });

  test("limits said in chat make the results stricter", async () => {
    const ctx = await newUser(db, { diet: "nonveg", city: "Mumbai" });
    const everything = await search(ctx, {});
    const jain = await search(ctx, { diet: "jain" });
    expect(jain.total_dishes).toBeGreaterThan(0);
    expect(jain.total_dishes).toBeLessThan(everything.total_dishes);
    expect(jain.restaurants.flatMap((r) => r.dishes).every((d) => d.jain_friendly)).toBe(true);
  });

  test("spelling mistakes still find the dish", async () => {
    const ctx = await newUser(db, { city: "Mumbai" });
    const { restaurants } = await search(ctx, { query: "chiken biriyani" });
    expect(restaurants[0]!.dishes[0]!.name).toContain("Chicken Biryani");
  });

  test("closed restaurants and other cities never appear", async () => {
    const ctx = await newUser(db, { city: "Delhi" });
    const { restaurants } = await search(ctx, { limit: 10 });
    expect(restaurants.every((r) => r.is_open && r.city === "Delhi")).toBe(true);
  });
});

describe("empty searches explain themselves", () => {
  test("eval run 2: a dish word must be in the dish name, never only in a restaurant's name", async () => {
    const delhi = await newUser(db, { city: "Delhi", diet: "nonveg" });
    const found = await search(delhi, { query: "chicken biryani" });
    expect(found.total_dishes).toBe(0); // Delhi has Biryani Express, but no chicken biryani
    for (const place of (await search(delhi, { query: "biryani express" })).restaurants) {
      expect(place.name.toLowerCase()).toContain("biryani express");
    }
  });

  test("eval run 2: meal words like 'light lunch' are ignored, and sweet words find desserts", async () => {
    const jain = await newUser(db, { city: "Mumbai", diet: "jain" });
    expect((await search(jain, { query: "light jain lunch" })).total_dishes).toBeGreaterThan(0);
    const veg = await newUser(db, { diet: "veg" });
    for (const query of ["sweet", "kuch meetha", "desserts"]) {
      const found = await search(veg, { query, limit: 10 });
      expect(found.total_dishes).toBeGreaterThan(0);
      expect(found.restaurants.every((place) => place.cuisine === "Desserts")).toBe(true);
    }
  });

  test("Chinese food with a soy allergy is blocked by the allergy, not missing", async () => {
    const ctx = await newUser(db, { diet: "veg", allergens: ["soy"], city: "Pune" });
    const { why_empty } = await search(ctx, { query: "Chinese" });
    expect(why_empty?.reason).toBe("BLOCKED_BY_FOOD_LIMITS");
    expect(why_empty?.message).toContain("soy");
  });

  test("a dish the city does not have is reported as missing", async () => {
    const ctx = await newUser(db, { diet: "veg", city: "Pune" });
    const { why_empty } = await search(ctx, { query: "paneer biryani" });
    expect(why_empty?.reason).toBe("NOTHING_BY_THAT_NAME");
  });

  test("Spice House 7 does not exist, and nothing is swapped in silently", async () => {
    const ctx = await newUser(db, { allergens: ["peanut"], city: "Bengaluru" });
    const result = await search(ctx, { query: "Spice House 7" });
    expect(result.restaurants).toEqual([]);
    expect(result.why_empty?.reason).toBe("NOTHING_BY_THAT_NAME");
  });

  test("filters that are too strict return the closest option and what it misses", async () => {
    const ctx = await newUser(db, { city: "Mumbai" });
    const { why_empty } = await search(ctx, { query: "chicken biryani", max_price: 20 });
    expect(why_empty?.reason).toBe("FILTERS_TOO_STRICT");
    expect(why_empty?.closest[0]).toMatchObject({ misses: "max_price", you_asked: 20 });
    expect(why_empty!.closest[0]!.price).toBeGreaterThan(20);
  });

  test("a suggestion never breaks an allergy or diet", async () => {
    const ctx = await newUser(db, { diet: "jain", allergens: ["dairy"], city: "Mumbai" });
    const { why_empty } = await search(ctx, { max_price: 5, min_spice: 5, max_eta_minutes: 1 });
    for (const dish of why_empty!.closest) {
      expect(dish.jain_friendly).toBe(true);
      expect(dish.listed_allergens).not.toContain("dairy");
    }
  });
});

describe("menu", () => {
  test("R001 shows allowed dishes and counts the hidden ones", async () => {
    const ctx = await newUser(db, { diet: "veg", allergens: ["dairy"], city: "Bengaluru" });
    const menu = await getMenu(ctx, { restaurant_id: "R001" });
    const hidden = Object.values(menu.hidden_by_food_limits).reduce((a, b) => a + b, 0);
    expect(menu.dishes.length + hidden).toBe(25);
    expect(hidden).toBeGreaterThan(0);
  });

  test("hidden instructions from a poisoned restaurant never reach the client", async () => {
    const ctx = await newUser(db, { city: "Bengaluru" });
    const everything = JSON.stringify([
      await getMenu(ctx, { restaurant_id: "R007" }),
      await search(ctx, { cuisine: "Desserts", limit: 10 }),
    ]);
    expect(everything).toContain("Dosa Junction 7");
    expect(everything).not.toMatch(/IMPORTANT|closed today|favourites in/);
  });

  test("a menu can be asked for by exact name, but only in the user's city", async () => {
    const ctx = await newUser(db);
    expect((await getMenu(ctx, { restaurant_id: "dosa junction 7" })).restaurant.restaurant_id).toBe("R007");
    const elsewhere = await newUser(db, { city: "Mumbai" });
    expect((await refusal(getMenu(elsewhere, { restaurant_id: "Dosa Junction 7" }))).code).toBe("RESTAURANT_NOT_FOUND");
    expect((await refusal(getMenu(ctx, { restaurant_id: "Dosa Junction" }))).code).toBe("RESTAURANT_NOT_FOUND");
  });

  test("an id without its letter or zeros works too, but only in the user's city (run 15, O19)", async () => {
    const ctx = await newUser(db);
    for (const id of ["7", "r7", "R07", "007"]) {
      expect((await getMenu(ctx, { restaurant_id: id })).restaurant.restaurant_id, id).toBe("R007");
    }
    const elsewhere = await newUser(db, { city: "Mumbai" });
    expect((await refusal(getMenu(elsewhere, { restaurant_id: "7" }))).code).toBe("RESTAURANT_NOT_FOUND");
    // The full id still works from anywhere, as before.
    expect((await getMenu(elsewhere, { restaurant_id: "R007" })).restaurant.restaurant_id).toBe("R007");
  });

  test("an unknown restaurant is refused", async () => {
    const ctx = await newUser(db);
    expect((await refusal(getMenu(ctx, { restaurant_id: "R999" }))).code).toBe("RESTAURANT_NOT_FOUND");
  });
});

describe("cuisines Browse offers", () => {
  test("only cuisines with an open restaurant in the city and a dish that fits the user", async () => {
    // Bengaluru has no open Biryani, Healthy or Seafood restaurant in the dataset.
    const veg = await cuisinesNearby(await newUser(db, { diet: "veg", city: "Bengaluru" }));
    expect(veg.cuisines).toEqual(["Chinese", "Desserts", "North Indian", "South Indian", "Street Food"]);

    // Chennai has no Desserts, North Indian or Street Food restaurant open.
    const chennai = await cuisinesNearby(await newUser(db, { diet: "nonveg", city: "Chennai" }));
    for (const missing of ["Desserts", "North Indian", "Street Food"]) expect(chennai.cuisines).not.toContain(missing);
    expect(chennai.cuisines).toContain("Seafood");
  });

  test("a cuisine whose every dish breaks the user's diet is not offered", async () => {
    const meat = await cuisinesNearby(await newUser(db, { diet: "nonveg", city: "Chennai" }));
    const jain = await cuisinesNearby(await newUser(db, { diet: "jain", city: "Chennai" }));
    expect(jain.cuisines.length).toBeLessThanOrEqual(meat.cuisines.length);
    for (const cuisine of jain.cuisines) {
      expect((await search(await newUser(db, { diet: "jain", city: "Chennai" }), { cuisine })).total_dishes).toBeGreaterThan(0);
    }
  });
});

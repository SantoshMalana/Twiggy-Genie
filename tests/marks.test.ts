import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Taste } from "../app/_ui/marks";
import { loadDataset } from "../src/domain/dataset";
import { taste } from "../src/domain/taste";

test("spice levels 0 to 5 read as words with chillies, matching the Mild and Spicy filters", () => {
  expect([0, 1, 2, 3, 4, 5].map((level) => taste(level, "North Indian"))).toEqual([
    { kind: "spice", word: "Not spicy", chillies: 0 },
    { kind: "spice", word: "Mild", chillies: 1 },
    { kind: "spice", word: "Mild", chillies: 1 },
    { kind: "spice", word: "Spicy", chillies: 2 },
    { kind: "spice", word: "Spicy", chillies: 2 },
    { kind: "spice", word: "Very spicy", chillies: 3 },
  ]);
});

test("a dessert reads Sweet, never Mild, whatever spice level the data gives it", () => {
  expect(taste(0, "Desserts")).toEqual({ kind: "sweet", word: "Sweet" });
  expect(taste(1, "Desserts")).toEqual({ kind: "sweet", word: "Sweet" });
  const html = renderToStaticMarkup(createElement(Taste, { level: 1, cuisine: "Desserts" }));
  expect(html).toContain("Sweet");
  expect(html).not.toContain("Mild");
});

test("in the data, every sweet is served only by Desserts restaurants, so the cuisine is a safe signal", () => {
  const { restaurants, dishes } = loadDataset();
  const cuisineOf = new Map(restaurants.map((r) => [r.id, r.cuisine]));
  const base = (name: string) => name.replace(/ \((Regular|Large|Combo|Special)\)$/, "");
  const cuisinesByDish = new Map<string, Set<string>>();
  for (const dish of dishes) {
    const set = cuisinesByDish.get(base(dish.name)) ?? new Set();
    set.add(cuisineOf.get(dish.restaurant_id)!);
    cuisinesByDish.set(base(dish.name), set);
  }
  const sweets = [...cuisinesByDish].filter(([, cuisines]) => cuisines.has("Desserts")).map(([name]) => name).sort();
  expect(sweets).toEqual(["Chocolate Brownie", "Fruit Custard", "Gulab Jamun", "Peanut Chikki", "Rasmalai"]);
  for (const name of sweets) expect([...cuisinesByDish.get(name)!]).toEqual(["Desserts"]);
});

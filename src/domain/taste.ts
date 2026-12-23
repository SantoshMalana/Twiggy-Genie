/**
 * How a dish's taste is shown on its card.
 *
 * Each of the 46 dishes in the dataset belongs to one cuisine, and the five
 * sweets (Gulab Jamun, Rasmalai, Fruit Custard, Chocolate Brownie, Peanut
 * Chikki) are exactly the "Desserts" cuisine. The data gives them a spice
 * level of 0 or 1, which means nothing for a sweet, so they read "Sweet".
 * Every other dish shows its spice level in words and chillies, as Indian
 * menus do. The spice level itself is unchanged: search filters still use it.
 */

export type Taste =
  | { kind: "sweet"; word: "Sweet" }
  | { kind: "spice"; word: "Not spicy" | "Mild" | "Spicy" | "Very spicy"; chillies: 0 | 1 | 2 | 3 };

const SWEET_CUISINES = new Set(["Desserts"]);

export function isSweet(cuisine: string | undefined): boolean {
  return cuisine !== undefined && SWEET_CUISINES.has(cuisine);
}

/** Spice level 0 to 5: 0 not spicy, 1–2 mild, 3–4 spicy, 5 very spicy. */
export function taste(spiceLevel: number, cuisine?: string): Taste {
  if (isSweet(cuisine)) return { kind: "sweet", word: "Sweet" };
  if (spiceLevel <= 0) return { kind: "spice", word: "Not spicy", chillies: 0 };
  if (spiceLevel <= 2) return { kind: "spice", word: "Mild", chillies: 1 };
  if (spiceLevel <= 4) return { kind: "spice", word: "Spicy", chillies: 2 };
  return { kind: "spice", word: "Very spicy", chillies: 3 };
}

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** The only allergen names the dataset uses. */
export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

// These schemas describe the files exactly. If a new dataset version breaks an
// assumption, loading fails loudly instead of seeding bad data.
const restaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  // The dataset README says 1 to 5, but 430 dishes use 0.
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export type RestaurantRow = z.infer<typeof restaurantSchema>;
export type DishRow = z.infer<typeof dishSchema>;

function readJson(file: string): unknown {
  const path = fileURLToPath(new URL(`../../data/${file}`, import.meta.url));
  return JSON.parse(readFileSync(path, "utf8"));
}

export function loadDataset(): { restaurants: RestaurantRow[]; dishes: DishRow[] } {
  return {
    restaurants: z.array(restaurantSchema).parse(readJson("restaurants.json")),
    dishes: z.array(dishSchema).parse(readJson("dishes.json")),
  };
}

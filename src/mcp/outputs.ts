import { z } from "zod";

/**
 * The exact shape of every tool's answer. MCP clients receive these as output
 * schemas, so an AI knows what it will get before it calls a tool.
 */

const dish = z.object({
  dish_id: z.string(),
  name: z.string(),
  price: z.number().describe("Rupees"),
  type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().describe("0 is not spicy, 5 is very spicy"),
  listed_allergens: z.array(z.string()).describe("What the menu lists. It does not cover traces"),
  rating: z.number(),
  prep_minutes: z.number(),
  warnings: z.array(z.string()).describe("Tell the user about these"),
});

const dishWithEta = dish.extend({ eta_minutes: z.number() });

const restaurant = z.object({
  restaurant_id: z.string(),
  name: z.string(),
  cuisine: z.string(),
  city: z.string(),
  rating: z.number(),
  is_open: z.boolean(),
  usual_hours: z.string(),
});

export const searchOutput = z.object({
  restaurants: z.array(
    restaurant.extend({
      fastest_eta_minutes: z.number(),
      matching_dishes: z.number(),
      dishes: z.array(dishWithEta).describe("The best matches, not the full menu"),
    }),
  ),
  total_dishes: z.number(),
  why_empty: z
    .object({
      reason: z.enum(["BLOCKED_BY_FOOD_LIMITS", "NOTHING_BY_THAT_NAME", "FILTERS_TOO_STRICT"]),
      message: z.string(),
      next_step: z.string(),
      closest: z.array(
        dishWithEta.extend({
          misses: z.string().describe("The filter this dish does not meet"),
          you_asked: z.number().optional(),
          restaurant,
        }),
      ),
      similar_restaurants: z
        .array(z.object({ restaurant_id: z.string(), name: z.string(), cuisine: z.string() }))
        .optional(),
    })
    .optional()
    .describe("Only present when nothing matched"),
});

export const menuOutput = z.object({
  restaurant,
  delivers_to_user: z.boolean(),
  dishes: z.array(dish),
  hidden_by_food_limits: z
    .record(z.string(), z.number())
    .describe("How many dishes were left out because of the user's diet or allergies"),
});

export const cartOutput = z.object({
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }).nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number(),
      line_total: z.number(),
      spice_level: z.number(),
      listed_allergens: z.array(z.string()),
    }),
  ),
  total: z.number().describe("Rupees"),
  // Written as anyOf, not a two-type array, so clients with one type per field (Gemini) accept it.
  // Zod only keeps anyOf when a branch has its own description.
  budget: z.union([z.number().describe("The user's budget for one order, in rupees"), z.null()]),
  over_budget: z.boolean(),
  limits_in_force: z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: z.array(z.string()),
  }),
  removed_for_new_limits: z
    .array(z.string())
    .optional()
    .describe("Dishes taken out because the user just mentioned a new limit. Tell the user"),
});

export const previewOutput = cartOutput.omit({ removed_for_new_limits: true }).extend({
  deliver_to: z.string(),
  eta_minutes: z.number(),
  warnings: z.array(z.string()).describe("Show these to the user"),
  needs_second_yes: z
    .array(z.string())
    .describe("If not empty (orders above ₹2,000), place_order will ask for a second yes for these reasons"),
  confirmation_id: z.string(),
  expires_at: z.string(),
  next_step: z.string(),
});

export const orderOutput = z.object({
  order_id: z.string(),
  status: z.enum(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]),
  restaurant: z.object({ restaurant_id: z.string(), name: z.string() }),
  items: z.array(
    z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), line_total: z.number() }),
  ),
  total: z.number().describe("Rupees"),
  deliver_to: z.string(),
  quoted_eta_minutes: z.number(),
  timeline: z.array(z.object({ status: z.string(), at: z.string() })),
  simulator_seconds_left: z.number(),
});

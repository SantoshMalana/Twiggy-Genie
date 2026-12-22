import { parseAllergies } from "./allergens";
import type { Allergen } from "./dataset";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

/** What a person will not eat. Used for the saved profile and for the cart. */
export interface FoodLimits {
  diet?: Diet;
  allergens: string[];
}

/** The parts of a database dish that the rules look at. */
export interface RuleDish {
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[];
}

export type Verdict =
  | { allowed: true; warnings: string[] }
  | {
      allowed: false;
      code: "ALLERGEN_BLOCKED" | "ALLERGEN_UNVERIFIED" | "DIET_BLOCKED";
      message: string;
    };

const DIET_ALLOWS: Record<Diet, (dish: RuleDish) => boolean> = {
  veg: (dish) => dish.vegType === "veg",
  jain: (dish) => dish.vegType === "veg" && dish.jainFriendly,
  eggetarian: (dish) => dish.vegType !== "nonveg",
  nonveg: () => true,
};

// Each diet allows everything the one before it allows, and more.
const STRICTEST_FIRST: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];

export function stricterDiet(a: Diet, b: Diet): Diet {
  return STRICTEST_FIRST.indexOf(a) <= STRICTEST_FIRST.indexOf(b) ? a : b;
}

/**
 * Dish names that often contain an allergen the dataset does not list.
 * These only add a warning. The dataset's own list decides what is blocked.
 */
const NAME_HINTS: Partial<Record<Allergen, RegExp>> = {
  gluten: /\bbhel puri\b/i,
};

/**
 * Decides whether a dish may be shown, added or ordered.
 *
 * It takes several sets of limits (the profile, plus anything said in chat) and
 * a dish must pass all of them. Adding limits can therefore only make the
 * answer stricter, never looser.
 *
 * It has no database or LLM calls, so tests can run it on every dish.
 */
export function checkDish(dish: RuleDish, ...limits: FoodLimits[]): Verdict {
  const allergies = parseAllergies(limits.flatMap((limit) => limit.allergens));

  const blockedBy = allergies.tracked.find((name) => dish.allergens.includes(name));
  if (blockedBy) {
    return {
      allowed: false,
      code: "ALLERGEN_BLOCKED",
      message: `${dish.name} contains ${label(blockedBy)}, which is on the allergy list.`,
    };
  }

  const dishName = dish.name.toLowerCase();
  const namedAllergen = allergies.untracked.find((word) => dishName.includes(word));
  if (namedAllergen) {
    return {
      allowed: false,
      code: "ALLERGEN_UNVERIFIED",
      message: `${dish.name} appears to contain ${namedAllergen}, which is on the allergy list.`,
    };
  }

  for (const { diet } of limits) {
    if (diet && !DIET_ALLOWS[diet](dish)) {
      return {
        allowed: false,
        code: "DIET_BLOCKED",
        message: `${dish.name} does not fit a ${diet} diet.`,
      };
    }
  }

  const warnings = allergies.untracked.map(
    (word) => `The menu does not track ${word}, so please check with the restaurant.`,
  );
  for (const name of allergies.tracked) {
    if (NAME_HINTS[name]?.test(dish.name)) {
      warnings.push(`${dish.name} often contains ${label(name)}, but the menu does not list it.`);
    }
  }
  return { allowed: true, warnings };
}

function label(name: Allergen): string {
  return name.replace("_", " ");
}

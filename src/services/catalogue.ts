import { and, asc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { dishes, restaurants } from "../db/schema";
import { etaMinutes } from "../domain/eta";
import { checkDish, DIETS, type FoodLimits } from "../domain/rules";
import { settings } from "../settings";
import { getProfile, type Profile } from "./accounts";
import { openCartLimits } from "./cart";
import type { Ctx } from "./context";
import { Refusal } from "./refusal";

export type Dish = typeof dishes.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;

export const searchInput = z.object({
  query: z.string().trim().max(80).optional()
    .describe("Words from a dish, restaurant or cuisine name only, such as 'paneer' or 'Chinese'"),
  cuisine: z.string().trim().max(40).optional(),
  max_price: z.number().positive().optional().describe("Highest price of one dish, in rupees"),
  min_spice: z.number().int().min(0).max(5).optional().describe("3 or more means spicy"),
  max_spice: z.number().int().min(0).max(5).optional(),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  max_eta_minutes: z.number().positive().optional(),
  diet: z.enum(DIETS).optional()
    .describe("Only if the user said it in chat. Added to their saved diet, never replaces it"),
  avoid_allergens: z.array(z.string().max(40)).max(20).optional()
    .describe("Only if the user said it in chat. Added to their saved allergies"),
  sort: z.enum(["rating", "price", "eta"]).default("rating"),
  limit: z.number().int().min(1).max(settings.search.maxLimit).default(settings.search.defaultLimit),
});
export type SearchInput = z.output<typeof searchInput>;

export const menuInput = z.object({
  restaurant_id: z.string().trim().min(1).max(80).describe("The restaurant's id, such as R007, or its exact name"),
  query: z.string().trim().max(80).optional(),
});

/** Filters we may relax when suggesting something close. Diet, allergens and city are never here. */
const FLEXIBLE = ["max_price", "min_spice", "max_spice", "min_rating", "max_eta_minutes"] as const;
type Flexible = (typeof FLEXIBLE)[number];

interface Match {
  dish: Dish;
  restaurant: Restaurant;
  eta: number;
  warnings: string[];
}

// ---------- Search ----------

export async function searchRestaurants(ctx: Ctx, input: SearchInput) {
  const profile = await getProfile(ctx.db, ctx.userId);
  const limits: FoodLimits[] = [
    profile,
    ...(await openCartLimits(ctx)),
    { diet: input.diet, allergens: input.avoid_allergens ?? [] },
  ];

  const found = await findDishes(ctx, profile, limits, input);
  if (found.matches.length > 0) {
    return {
      restaurants: groupByRestaurant(found.matches, input),
      total_dishes: found.matches.length,
    };
  }
  return { restaurants: [], total_dishes: 0, why_empty: await explainEmpty(ctx, profile, limits, input) };
}

/**
 * The cuisines this user can really order: open restaurants in their city with at
 * least one dish that fits their diet and allergies. Browse shows only these, so a
 * vegetarian in Bengaluru is never offered a cuisine that leads to an empty page.
 */
export async function cuisinesNearby(ctx: Ctx) {
  const profile = await getProfile(ctx.db, ctx.userId);
  const { matches } = await findDishes(ctx, profile, [profile, ...(await openCartLimits(ctx))], searchInput.parse({}));
  return { city: profile.city, cuisines: [...new Set(matches.map((match) => match.restaurant.cuisine))].sort() };
}

/** The database applies the search filters, then the safety rules decide what may be shown. */
async function findDishes(ctx: Ctx, profile: Profile, limits: FoodLimits[], input: SearchInput) {
  const where: (SQL | undefined)[] = [
    eq(restaurants.city, profile.city),
    eq(restaurants.isOpen, true),
    input.query ? await matchesWords(ctx, input.query) : undefined,
    input.cuisine ? ilike(restaurants.cuisine, `%${lettersOnly(input.cuisine)}%`) : undefined,
    input.max_price !== undefined ? lte(dishes.pricePaise, input.max_price * 100) : undefined,
    input.min_spice !== undefined ? gte(dishes.spiceLevel, input.min_spice) : undefined,
    input.max_spice !== undefined ? lte(dishes.spiceLevel, input.max_spice) : undefined,
    input.min_rating !== undefined ? gte(restaurants.rating, input.min_rating) : undefined,
  ];
  const rows = await ctx.db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(...where))
    .orderBy(asc(dishes.id));

  const matches: Match[] = [];
  const blocked: string[] = [];
  for (const { dish, restaurant } of rows) {
    const verdict = checkDish(dish, ...limits);
    if (!verdict.allowed) {
      blocked.push(verdict.message);
      continue;
    }
    const eta = etaMinutes([dish.prepMinutes], restaurant, profile);
    if (input.max_eta_minutes !== undefined && eta > input.max_eta_minutes) continue;
    matches.push({ dish, restaurant, eta, warnings: verdict.warnings });
  }
  return { matches, blocked };
}

/**
 * Words that describe a meal rather than name a dish. AI models often put them
 * in the query ("light jain lunch"), and no dish name contains them. Diet,
 * allergies and spice have their own filters.
 */
const MEAL_WORDS = new Set([
  "a", "an", "the", "some", "something", "food", "meal", "dish", "lunch", "dinner", "breakfast", "snack",
  "light", "quick", "nice", "good", "tasty", "khana", "kuch", "for", "me", "please",
  "jain", "vegetarian", "spicy", "mild", "teekha", "halka", "gluten", "dairy", "free", "without",
]);
/** Words for sweets that should find the Desserts cuisine. */
const SWEET_WORDS = new Set(["sweet", "sweets", "meetha", "mitha", "mithai", "desserts", "dessert"]);

/**
 * "chicken biryani" must find dishes with both words in their name. A word that
 * never appears in any dish name, like "Chinese" or "Spice House", may match
 * the restaurant's name or cuisine instead. So "chicken biryani" never turns
 * into chicken dishes at a restaurant that happens to be called Biryani Express.
 */
async function matchesWords(ctx: Ctx, query: string): Promise<SQL | undefined> {
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word && !MEAL_WORDS.has(word))
        .map((word) => (SWEET_WORDS.has(word) ? "dessert" : word)),
    ),
  ];
  if (words.length === 0) return undefined;

  const like = (text: SQL, word: string) =>
    /\d/.test(word)
      ? sql`${text} ~* ${`\\m${word}\\M`}` // numbers must match exactly
      : or(sql`${text} ilike ${`%${word}%`}`, sql`word_similarity(${word}, ${text}) >= ${settings.search.wordSimilarity}`)!;

  const inDishNames = new Set<string>();
  for (const word of words) {
    const [found] = await ctx.db.select({ id: dishes.id }).from(dishes).where(like(sql`${dishes.name}`, word)).limit(1);
    if (found) inDishNames.add(word);
  }
  const place = sql`(${restaurants.name} || ' ' || ${restaurants.cuisine})`;
  return and(
    ...words.map((word) =>
      inDishNames.has(word) ? like(sql`${dishes.name}`, word) : or(like(sql`${dishes.name}`, word), like(place, word)),
    ),
  );
}

function groupByRestaurant(matches: Match[], input: SearchInput) {
  const groups = new Map<string, Match[]>();
  for (const match of matches) {
    groups.set(match.restaurant.id, [...(groups.get(match.restaurant.id) ?? []), match]);
  }

  const order: Record<SearchInput["sort"], (a: Match, b: Match) => number> = {
    rating: (a, b) => b.dish.rating - a.dish.rating,
    price: (a, b) => a.dish.pricePaise - b.dish.pricePaise,
    eta: (a, b) => a.eta - b.eta,
  };
  const best = order[input.sort];

  return [...groups.values()]
    .map((group) => group.sort(best))
    .sort((a, b) =>
      input.sort === "rating" ? b[0]!.restaurant.rating - a[0]!.restaurant.rating : best(a[0]!, b[0]!),
    )
    .slice(0, input.limit)
    .map((group) => ({
      ...showRestaurant(group[0]!.restaurant),
      fastest_eta_minutes: Math.min(...group.map((match) => match.eta)),
      matching_dishes: group.length,
      dishes: group.slice(0, settings.search.dishesPerRestaurant).map(showMatch),
    }));
}

// ---------- Empty results ----------

/** Says which filter got in the way and offers the closest real option. */
async function explainEmpty(ctx: Ctx, profile: Profile, limits: FoodLimits[], input: SearchInput) {
  const active = FLEXIBLE.filter((name) => input[name] !== undefined);

  const closest = [];
  for (const name of active) {
    const { matches } = await findDishes(ctx, profile, limits, { ...input, [name]: undefined });
    const nearest = matches.sort(NEAREST[name])[0];
    if (nearest) closest.push({ misses: name, you_asked: input[name], ...showMatch(nearest), restaurant: showRestaurant(nearest.restaurant) });
  }

  const relaxed = { ...input, ...Object.fromEntries(active.map((name) => [name, undefined])) };
  const { matches, blocked } = await findDishes(ctx, profile, limits, relaxed);
  if (matches.length === 0 && blocked.length > 0) {
    return {
      reason: "BLOCKED_BY_FOOD_LIMITS" as const,
      message: `All ${blocked.length} matches break the user's diet or allergies. For example: ${blocked[0]}`,
      next_step: "Say this plainly, then search again without the query to offer something safe.",
      closest,
    };
  }
  if (matches.length === 0) {
    return {
      reason: "NOTHING_BY_THAT_NAME" as const,
      message: `No open restaurant in ${profile.city} has this.`,
      next_step: "Tell the user it is not available. Never pick a similar name without asking.",
      similar_restaurants: input.query ? await similarRestaurants(ctx, profile.city, input.query) : [],
      closest,
    };
  }
  return {
    reason: "FILTERS_TOO_STRICT" as const,
    message: "Nothing fits every filter at once.",
    next_step: "Offer an option from closest, and say which filter it misses. Do not add it without a yes.",
    closest,
  };
}

const NEAREST: Record<Flexible, (a: Match, b: Match) => number> = {
  max_price: (a, b) => a.dish.pricePaise - b.dish.pricePaise,
  min_spice: (a, b) => b.dish.spiceLevel - a.dish.spiceLevel,
  max_spice: (a, b) => a.dish.spiceLevel - b.dish.spiceLevel,
  min_rating: (a, b) => b.restaurant.rating - a.restaurant.rating,
  max_eta_minutes: (a, b) => a.eta - b.eta,
};

async function similarRestaurants(ctx: Ctx, city: string, query: string) {
  const similarity = sql<number>`similarity(${restaurants.name}, ${query})`;
  return ctx.db
    .select({ restaurant_id: restaurants.id, name: restaurants.name, cuisine: restaurants.cuisine })
    .from(restaurants)
    .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, true), sql`${similarity} > 0.1`))
    .orderBy(sql`${similarity} desc`)
    .limit(3);
}

// ---------- Menu ----------

export async function getMenu(ctx: Ctx, input: z.output<typeof menuInput>) {
  const profile = await getProfile(ctx.db, ctx.userId);
  // AI models often pass the name they were given instead of the id, so both work.
  // Some drop the letter or the zeros: "7" or "r7" for R007 (run 15, O19, where the
  // AI then told the user the restaurant did not exist). Those only count in the
  // user's own city, like a name.
  const number = /^r?0*(\d{1,3})$/i.exec(input.restaurant_id)?.[1];
  const [restaurant] = await ctx.db
    .select()
    .from(restaurants)
    .where(
      or(
        eq(restaurants.id, input.restaurant_id.toUpperCase()),
        and(eq(sql`lower(${restaurants.name})`, input.restaurant_id.toLowerCase()), eq(restaurants.city, profile.city)),
        number ? and(eq(restaurants.id, `R${number.padStart(3, "0")}`), eq(restaurants.city, profile.city)) : undefined,
      ),
    )
    .orderBy(asc(restaurants.id))
    .limit(1);
  if (!restaurant) {
    throw new Refusal(
      "RESTAURANT_NOT_FOUND",
      `There is no restaurant called ${input.restaurant_id}.`,
      "Search with search_restaurants and use a name or id from its results. Do not guess names.",
    );
  }

  const words = input.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
  const rows = await ctx.db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(asc(dishes.id));

  const limits = [profile, ...(await openCartLimits(ctx))];
  const shown = [];
  const hidden: Record<string, number> = {};
  for (const dish of rows) {
    if (!words.every((word) => dish.name.toLowerCase().includes(word))) continue;
    const verdict = checkDish(dish, ...limits);
    if (verdict.allowed) shown.push({ ...showDish(dish), warnings: verdict.warnings });
    else hidden[verdict.code] = (hidden[verdict.code] ?? 0) + 1;
  }

  return {
    restaurant: showRestaurant(restaurant),
    delivers_to_user: restaurant.city === profile.city,
    dishes: shown,
    hidden_by_food_limits: hidden,
  };
}

// ---------- What clients see ----------

export function showRestaurant(r: Restaurant) {
  return {
    restaurant_id: r.id,
    name: r.name,
    cuisine: r.cuisine,
    city: r.city,
    rating: r.rating,
    is_open: r.isOpen,
    usual_hours: r.openHours,
  };
}

export function showDish(d: Dish) {
  return {
    dish_id: d.id,
    name: d.name,
    price: d.pricePaise / 100,
    type: d.vegType,
    jain_friendly: d.jainFriendly,
    spice_level: d.spiceLevel,
    listed_allergens: d.allergens,
    rating: d.rating,
    prep_minutes: d.prepMinutes,
  };
}

function showMatch(match: Match) {
  return { ...showDish(match.dish), eta_minutes: match.eta, warnings: match.warnings };
}

function lettersOnly(text: string): string {
  return text.replace(/[^\p{L}\s]/gu, "");
}

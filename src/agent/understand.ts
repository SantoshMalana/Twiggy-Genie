/**
 * Reads the few messages where a wrong guess would order food or change the
 * wrong dish. Plain code decides these, not an AI, so they always work the same
 * way and cost no AI calls. Everything else goes to the AI.
 */

const YES_WORDS = new Set([
  "yes", "y", "yeah", "yep", "yup", "ya", "ok", "okay", "sure", "confirm", "confirmed", "proceed",
  "place", "order", "go", "perfect", "great",
  // Hinglish
  "haan", "han", "haa", "ha", "ji", "theek", "thik", "karo", "kardo", "chalega", "sahi", "bilkul",
]);

/** Words that may stand beside a yes without changing what it means. */
const FILLER_WORDS = new Set([
  "please", "pls", "it", "the", "this", "that", "now", "ahead", "do", "for", "me", "my", "thanks",
  "thank", "you", "looks", "good", "fine", "genie", "bhai", "yaar", "hai", "kar", "de", "dijiye",
]);

/**
 * True only if every word is a yes or harmless. "yes but make it two" and
 * "ok cancel" contain other words, so they are not a clear yes.
 */
export function isClearYes(text: string): boolean {
  if (text.includes("?")) return false;
  if (/^\s*(👍|✅)+\s*$/u.test(text)) return true;
  const words = wordsOf(text);
  if (words.join(" ") === "do it") return true;
  return (
    words.length > 0 &&
    words.every((word) => YES_WORDS.has(word) || FILLER_WORDS.has(word)) &&
    words.some((word) => YES_WORDS.has(word))
  );
}

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5,
};

/** "make it two" -> 2, "do kar do" -> 2. Anything longer goes to the AI. */
export function quantityEdit(text: string): number | undefined {
  const line = wordsOf(text).filter((word) => word !== "please").join(" ");
  const match =
    /^(?:make|change) (?:it|that)(?: to)? (\w+)$/.exec(line) ?? /^(?:isko )?(\w+) (?:kar do|kardo)$/.exec(line);
  if (!match) return undefined;
  const word = match[1]!;
  const number = /^\d+$/.test(word) ? Number(word) : NUMBERS[word];
  return number && number > 0 ? number : undefined;
}

/** "order my usual", "same as last time", "repeat my last order". */
export function asksForUsual(text: string): boolean {
  const line = wordsOf(text).join(" ");
  return /\busual\b|\bsame as (last time|before|last order)\b|\brepeat (my |the )?(last )?order\b/.test(line);
}

export function asksToTrack(text: string): boolean {
  const line = wordsOf(text).join(" ");
  return /^(where s|where is|wheres|track|status of) (my |the )?(order|food)( now)?$|^order status$|^(mera )?order (kahan|kaha) hai$/.test(line);
}

/** "review my order", which is also what the page's button sends. */
export function asksForBill(text: string): boolean {
  const line = wordsOf(text).join(" ");
  return /^(review|preview|show|check) (me )?(my |the )?(order|cart|bill)$|^check ?out$/.test(line);
}

/** The AI only receives the cancel tool when the user's own message is about cancelling. */
export function mentionsCancel(text: string): boolean {
  return /\bcancel|\bradd\b|\bcall off\b/i.test(text);
}

const EDIT_WORDS = /\b(swap|replace|change|remove|delete|instead|hatao|hata do|badal|less|more)\b/i;

/**
 * "swap the paneer" with Kadai Paneer and Paneer Tikka in the cart could mean
 * either. Returns the items it could mean, or an empty list if it is clear.
 */
export function unclearItems(text: string, cartNames: string[]): string[] {
  if (!EDIT_WORDS.test(text) || /\b(all|both|every|everything|sab|dono)\b/i.test(text)) return [];
  const said = new Set(wordsOf(text));
  const scores = cartNames.map((name) => wordsOf(name).filter((word) => said.has(word)).length);
  const best = Math.max(0, ...scores);
  if (best === 0) return [];
  const matches = cartNames.filter((_, i) => scores[i] === best);
  return matches.length > 1 ? matches : [];
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const COUNTS: Record<string, number> = {
  ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4,
  paanch: 5, five: 5, chhe: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10,
};
const NOT_A_DISH = /^(you|we|i|it|not|they|that|this|minutes?|mins?|rupees|rs|ke|ka|ki|log|logon|people|persons?|baje|hours?)$/;

/**
 * "do chicken biryani bhej do" asks for two. Some AI models read "do" as the
 * English verb, so code finds the number and tells the AI. Only a count right
 * before a word counts, so "under 300" and "30 minutes" are not quantities.
 */
export function quantityAsked(text: string): number | undefined {
  const words = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i < words.length - 1; i++) {
    const count = /^\d{1,2}$/.test(words[i]!) ? Number(words[i]) : COUNTS[words[i]!];
    const next = words[i + 1]!;
    if (count && count <= 20 && /^[a-z]{3,}$/.test(next) && !NOT_A_DISH.test(next)) return count;
  }
  return undefined;
}

// ---------- Ask or act ----------

/** A dish, cuisine, taste, price, time, meal or diet: enough to choose a dish without asking. */
const FOOD_HINT = new RegExp(
  String.raw`\b(veg|vegetarian|vegan|jain|eggetarian|eggs?|non-?veg|chicken|mutton|fish|prawns?|paneer|gluten|dairy|nuts?|` +
    String.raw`soy|peanuts?|spicy|teekha|mild|sweet|meetha|desserts?|light|healthy|breakfast|lunch|dinner|snacks?|` +
    String.raw`biryanis?|dosas?|idlis?|thali|rice|noodles|curry|roti|naan|paratha|chaat|momos?|rolls?|pizza|burger|` +
    String.raw`chinese|indian|italian|under|below|within|budget|cheap|minutes|mins|rs|rupees)\b|₹|\d`,
  "i",
);
const BROWSING = /\b(show|list|menu|menus|dikhao|dikha|options|see|browse|compare|tell me about|what do you have)\b/i;
const QUESTION = /\?\s*$|^\s*(is|are|what|which|how|does|do you|can|could|why|when|kya|kaun|kitna|kitne)\b/i;
/** "make it spicy", "swap that": which dish is meant may really be unclear, so the AI may ask. */
const POINTS_BACK =
  /\b(make|swap|change|replace|remove|add|want|get|give)\s+(me\s+)?(it|that|this|them|those|these)\b|\b(it|that|this|them)\s*[.!]?\s*$/i;

/**
 * True when the message asks for food and already says enough to choose it, so
 * Genie should search, pick the best match and show the bill instead of asking.
 * Questions, browsing, edits to the cart and "make it spicy" are left to the AI.
 */
export function saysWhatToGet(text: string): boolean {
  return (
    FOOD_HINT.test(text) && !BROWSING.test(text) && !QUESTION.test(text) && !POINTS_BACK.test(text) && !EDIT_WORDS.test(text)
  );
}

/** "swap the paneer for…", "replace it", "badal do": the user wants one dish in the cart exchanged. */
export function asksToSwap(text: string): boolean {
  return /\b(swap|replace|switch|exchange|change|instead|badal|badlo)\b/i.test(text);
}

/** "less spicy", "milder", "kam teekha": a swap must then lower the spice level. */
const MILDER =
  /\b(less spicy|less hot|milder|mild|not (so |too |that )?spicy|less teekha|kam teekha|kam spicy|kam mirch|teekha nahi)\b/i;

export function wantsMilder(text: string): boolean {
  return MILDER.test(text);
}

// ---------- A message made only of limits ----------

/** What code can search for by itself, without the AI. */
export interface LimitSearch {
  diet?: "veg" | "jain" | "eggetarian";
  avoid_allergens?: string[];
  max_price?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
}

const ALLERGEN_WORDS: Record<string, string> = {
  gluten: "gluten", wheat: "gluten", dairy: "dairy", milk: "dairy", lactose: "dairy",
  peanut: "peanut", peanuts: "peanut", nut: "tree_nut", nuts: "tree_nut", soy: "soy", soya: "soy",
  egg: "egg", eggs: "egg", shellfish: "shellfish", prawn: "shellfish", prawns: "shellfish", seafood: "shellfish",
};
const ALLERGEN = Object.keys(ALLERGEN_WORDS).join("|");
const AVOIDS = [
  new RegExp(String.raw`\b(${ALLERGEN})[\s-]*free\b`, "gi"),
  new RegExp(String.raw`\b(?:no|without|avoid|allergic to|allergy to)\s+(?:any\s+)?(${ALLERGEN})\b`, "gi"),
  new RegExp(String.raw`\b(${ALLERGEN})\s+allergy\b`, "gi"),
];
const PRICE = /(?:\b(?:under|below|within|less than|upto|up to|max)\s*(?:rs\.?|₹)?\s*|₹\s*)(\d{2,5})\b|\b(\d{2,5})\s*(?:ke andar|se kam|ke neeche)\b/gi;
const ETA = /\b(\d{1,3})\s*(?:minutes?|mins?)\b/gi;
const MILD_WORDS = /\b(mild|not spicy|not too spicy|less spicy|kam teekha|zyada teekha nahi|teekha nahi)\b/gi;
const SPICY_WORDS = /\b(spicy|teekha|hot)\b/gi;
const DIET_WORDS = /\b(jain|vegetarian|veg|vegan|eggetarian)\b/gi;
/** Words that ask for food without naming a dish, a cuisine or anything code cannot search for. */
const NOTHING_TO_SEARCH = new Set([
  "food", "something", "anything", "kuch", "khana", "please", "pls", "order", "me", "get", "i", "im", "i'm", "want",
  "would", "like", "need", "a", "an", "some", "for", "my", "the", "that", "which", "arrives", "arrive", "delivered",
  "in", "and", "to", "it", "is", "am", "give", "chahiye", "lunch", "dinner", "breakfast", "meal", "light", "rs", "₹",
  "can", "you", "with", "only", "just", "also", "but", "fast", "quick", "today", "now",
]);

/**
 * "jain food, gluten free" or "something spicy under 300 that arrives in 30
 * minutes": a message that asks for food only by its limits, naming no dish or
 * cuisine. Returns the search those limits make, so code can choose a dish when
 * the AI asks instead. Undefined when the message names anything else, or no limit.
 */
export function limitsOnly(text: string): LimitSearch | undefined {
  let rest = ` ${text.toLowerCase()} `;
  const found: LimitSearch = {};
  const take = (pattern: RegExp, use: (match: RegExpExecArray) => void) => {
    for (const match of rest.matchAll(pattern)) use(match);
    rest = rest.replace(pattern, " ");
  };
  take(MILD_WORDS, () => (found.max_spice = 2));
  take(SPICY_WORDS, () => (found.min_spice ??= found.max_spice === undefined ? 3 : undefined));
  if (found.min_spice === undefined) delete found.min_spice;
  for (const pattern of AVOIDS) {
    take(pattern, (match) => {
      const allergen = ALLERGEN_WORDS[match[1]!.toLowerCase()]!;
      found.avoid_allergens = [...new Set([...(found.avoid_allergens ?? []), allergen])];
    });
  }
  take(PRICE, (match) => (found.max_price = Number(match[1] ?? match[2])));
  take(ETA, (match) => (found.max_eta_minutes = Number(match[1])));
  take(DIET_WORDS, (match) => {
    const word = match[1]!;
    found.diet = word === "jain" ? "jain" : word === "eggetarian" ? (found.diet ?? "eggetarian") : found.diet === "jain" ? "jain" : "veg";
    // Vegan is not one of Twiggy's diets: vegetarian with no dairy and no egg.
    if (word === "vegan") found.avoid_allergens = [...new Set([...(found.avoid_allergens ?? []), "dairy", "egg"])];
  });
  if (Object.keys(found).length === 0) return undefined;
  const left = rest.split(/[^\p{L}\p{N}'₹]+/u).filter((word) => word && !NOTHING_TO_SEARCH.has(word));
  return left.length === 0 ? found : undefined;
}

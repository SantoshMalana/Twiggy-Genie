import { ALLERGENS, type Allergen } from "./dataset";

/**
 * Everyday words, including common Hindi ones, mapped to the dataset's names.
 * A specific nut maps to the whole group, because the dataset cannot tell us
 * which nut a dish contains. Being too strict is the safe mistake here.
 */
const SYNONYMS: Record<Allergen, string[]> = {
  peanut: ["peanut", "groundnut", "moongphali", "mungfali", "nut"],
  tree_nut: [
    "tree nut", "nut", "cashew", "kaju", "almond", "badam", "pista",
    "pistachio", "walnut", "akhrot", "hazelnut", "dry fruit",
  ],
  dairy: [
    "dairy", "milk", "lactose", "paneer", "cheese", "butter", "ghee",
    "curd", "dahi", "yogurt", "yoghurt", "cream", "doodh",
  ],
  gluten: ["gluten", "wheat", "maida", "atta"],
  soy: ["soy", "soya", "soybean", "tofu"],
  egg: ["egg", "anda"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster", "jhinga"],
};

// Longest first, so "tree nut" is recognised before the plain word "nut".
const KNOWN_WORDS = [...new Set(Object.values(SYNONYMS).flat())].sort(
  (a, b) => b.length - a.length,
);

/** People and programs write these to mean "no allergies". */
const NO_ALLERGY = new Set(["none", "no", "nil", "na", "n/a", "nothing", "-"]);

export interface AllergyList {
  /** Allergens the dataset can check for us. */
  tracked: Allergen[];
  /** Allergens the dataset says nothing about, such as "fish" or "mustard". */
  untracked: string[];
}

/** Accepts words or short phrases: "peanuts", "Tree_Nut", "milk products". */
export function parseAllergies(words: string[]): AllergyList {
  const tracked = new Set<Allergen>();
  const untracked = new Set<string>();

  // "peanuts and fish" is two allergies, so split it before looking words up.
  const entries = words
    .filter((entry) => !NO_ALLERGY.has(entry.trim().toLowerCase()))
    .flatMap((entry) => entry.split(/[,;/&+]|\b(?:and|or)\b/i));

  for (const raw of entries) {
    // Seafood covers shellfish, which the dataset tracks, and fish, which it does not.
    let phrase = clean(raw).replace(/\bseafood\b/, "shellfish");
    if (!phrase) continue;
    if (/\bseafood\b/.test(clean(raw))) untracked.add("fish");

    let recognised = false;
    for (const word of KNOWN_WORDS) {
      const pattern = new RegExp(`\\b${word}\\b`);
      if (!pattern.test(phrase)) continue;
      recognised = true;
      phrase = phrase.replace(pattern, " ");
      for (const name of ALLERGENS) {
        if (SYNONYMS[name].includes(word)) tracked.add(name);
      }
    }
    if (!recognised) untracked.add(phrase);
  }

  return { tracked: [...tracked], untracked: [...untracked] };
}

/** "Tree_Nuts" -> "tree nut", so spelling and plurals do not matter. */
function clean(raw: string): string {
  return raw
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)
    .map((word) => word.replace(/(?<=\w{2})s$/, ""))
    .join(" ");
}

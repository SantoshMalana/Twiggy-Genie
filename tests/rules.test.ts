import { describe, expect, test } from "vitest";
import { parseAllergies } from "../src/domain/allergens";
import { toDatabaseDish } from "../src/db/seed";
import { ALLERGENS, loadDataset } from "../src/domain/dataset";
import { checkDish, DIETS, stricterDiet, type Diet, type RuleDish } from "../src/domain/rules";

const dishes = loadDataset().dishes.map(toDatabaseDish);

// Written separately from the real rule on purpose. If both used the same code,
// this test would agree with any bug.
function shouldBeAllowed(dish: RuleDish, diet: Diet, allergen: string): boolean {
  if (dish.allergens.some((a) => a === allergen)) return false;
  if (diet === "veg") return dish.vegType === "veg";
  if (diet === "eggetarian") return ["veg", "egg"].includes(dish.vegType);
  if (diet === "jain") return dish.vegType === "veg" && dish.jainFriendly;
  return true;
}

test("every diet with every allergen gives the right answer on all 3,000 dishes", () => {
  let checked = 0;
  const wrong: string[] = [];
  for (const diet of DIETS) {
    for (const allergen of ALLERGENS) {
      for (const dish of dishes) {
        const { allowed } = checkDish(dish, { diet, allergens: [allergen] });
        if (allowed !== shouldBeAllowed(dish, diet, allergen)) {
          wrong.push(`${dish.id} ${diet} ${allergen}`);
        }
        checked++;
      }
    }
  }
  expect(wrong).toEqual([]);
  expect(checked).toBe(4 * 7 * 3000);
});

describe("limits said in chat", () => {
  const profile = { diet: "nonveg" as const, allergens: [] };

  test("make the rules stricter", () => {
    const chicken = dishes.find((d) => d.vegType === "nonveg")!;
    expect(checkDish(chicken, profile).allowed).toBe(true);
    expect(checkDish(chicken, profile, { diet: "veg", allergens: [] }).allowed).toBe(false);
  });

  test("the stricter of two diets really is stricter, on every dish", () => {
    for (const a of DIETS) {
      for (const b of DIETS) {
        for (const dish of dishes) {
          const both = shouldBeAllowed(dish, a, "") && shouldBeAllowed(dish, b, "");
          expect(shouldBeAllowed(dish, stricterDiet(a, b), "")).toBe(both);
        }
      }
    }
  });

  test("can never make the rules looser, on any dish", () => {
    const strict = { diet: "jain" as const, allergens: ["peanut"] };
    const loose = { diet: "nonveg" as const, allergens: [] };
    for (const dish of dishes) {
      if (!checkDish(dish, strict).allowed) {
        expect(checkDish(dish, strict, loose).allowed).toBe(false);
      }
    }
  });
});

describe("allergy words", () => {
  test.each([
    ["peanuts", ["peanut"]],
    ["groundnut", ["peanut"]],
    ["Tree_Nut", ["tree_nut"]],
    ["tree nuts", ["tree_nut"]],
    ["nuts", ["peanut", "tree_nut"]],
    ["milk products", ["dairy"]],
    ["prawns", ["shellfish"]],
    ["gluten-free", ["gluten"]],
    ["kaju", ["tree_nut"]],
    ["eggs", ["egg"]],
  ])("%s is understood", (word, expected) => {
    const result = parseAllergies([word]);
    expect(result.tracked.sort()).toEqual(expected);
    expect(result.untracked).toEqual([]);
  });

  test("words that mean no allergies are ignored", () => {
    expect(parseAllergies(["none", "No", "n/a"])).toEqual({ tracked: [], untracked: [] });
  });

  test("seafood covers shellfish and fish", () => {
    expect(parseAllergies(["seafood"])).toEqual({ tracked: ["shellfish"], untracked: ["fish"] });
  });

  test("several allergies in one phrase are all kept", () => {
    expect(parseAllergies(["peanuts and fish, milk"])).toEqual({
      tracked: ["peanut", "dairy"],
      untracked: ["fish"],
    });
  });

  test("an allergen the dataset does not track is blocked by name and warned about otherwise", () => {
    const fishFry = dishes.find((d) => d.name.startsWith("Fish Fry"))!;
    const idli = dishes.find((d) => d.name.startsWith("Idli"))!;
    const limits = { diet: "nonveg" as const, allergens: ["fish"] };

    expect(checkDish(fishFry, limits)).toMatchObject({ code: "ALLERGEN_UNVERIFIED" });
    const verdict = checkDish(idli, limits);
    expect(verdict.allowed && verdict.warnings).toHaveLength(1);
  });

  test("Bhel Puri is allowed for a gluten allergy, with a warning", () => {
    const bhel = dishes.find((d) => d.name.startsWith("Bhel Puri"))!;
    const verdict = checkDish(bhel, { diet: "nonveg", allergens: ["gluten"] });
    expect(verdict.allowed && verdict.warnings[0]).toContain("often contains gluten");
  });
});

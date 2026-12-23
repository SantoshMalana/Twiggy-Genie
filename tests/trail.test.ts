import { expect, test } from "vitest";
import { describe as say, modelName, type ToolPart } from "../app/_ui/trail";

const search = (input: object, total = 28): ToolPart => ({
  type: "dynamic-tool",
  toolName: "search_restaurants",
  toolCallId: "t1",
  state: "output-available",
  input,
  output: { ok: true, total_dishes: total },
});

test("the trail names a diet only when it limits the search", () => {
  expect(say(search({ query: "paneer", max_price: 300, diet: "nonveg" }))).toBe("Searched menus and found 28 dishes: paneer, up to ₹300");
  expect(say(search({ query: "paneer", diet: "veg" }))).toBe("Searched menus and found 28 dishes: paneer, veg only");
  expect(say(search({ diet: "jain", avoid_allergens: ["peanut"] }, 0))).toBe("Searched menus and found no dishes: Jain only, no peanut");
});

test("live test: a filter sent twice is said once", () => {
  expect(say(search({ query: "spicy", min_spice: 3, max_price: 300 }))).toBe("Searched menus and found 28 dishes: spicy, up to ₹300");
});

test("a food refusal reads as the rules stopping it, not as an error", () => {
  const refused: ToolPart = { type: "dynamic-tool", toolName: "add_to_cart", toolCallId: "t2", state: "output-available", input: {}, output: { ok: false, code: "ALLERGEN_BLOCKED", message: "x" } };
  expect(say(refused)).toBe("Stopped by your diet and allergy rules");
});

test("model ids become names a person can read", () => {
  expect(modelName("groq/openai/gpt-oss-120b")).toBe("Groq gpt-oss-120b");
  expect(modelName("bedrock/global.amazon.nova-2-lite-v1:0")).toBe("Amazon Nova 2 Lite");
});

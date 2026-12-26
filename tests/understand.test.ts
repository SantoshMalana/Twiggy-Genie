import { describe, expect, test } from "vitest";
import {
  asksForBill, asksForUsual, asksToTrack, isClearYes, mentionsCancel, quantityAsked, quantityEdit, saysWhatToGet,
  limitsOnly, unclearItems, wantsMilder,
} from "../src/agent/understand";

describe("a clear yes", () => {
  test.each([
    "yes", "Yes!", "yes please", "ok", "Okay, place it", "sure, go ahead", "confirm", "place the order",
    "do it", "haan", "haan ji", "theek hai", "kar do ji", "ok bhai", "👍", "yes, looks good",
  ])("%s", (text) => expect(isClearYes(text)).toBe(true));

  // Every one of these must NOT place an order.
  test.each([
    "no", "yes but make it two", "ok cancel", "don't order", "do not place it", "yes?", "is it ok?",
    "not yet", "wait", "yes and add a coke", "okay what about dessert", "place it tomorrow", "nahi",
    "order something else", "maybe", "", "   ", "good", "it", "order biryani", "yes no", "haan lekin kam spicy",
  ])("not: %s", (text) => expect(isClearYes(text)).toBe(false));
});

test.each([
  ["make it two", 2], ["Make it 3 please", 3], ["change that to four", 4], ["do kar do", 2], ["isko teen kar do", 3],
  ["make it spicy", undefined], ["make it zero", undefined], ["make two dosas", undefined], ["two", undefined],
])("quantity in %j is %s", (text, expected) => expect(quantityEdit(text)).toBe(expected));

test.each([
  ["where's my order", true], ["Where is my food?", true], ["track my order", true], ["order kahan hai", true],
  ["track down a good biryani", false], ["order a dosa", false],
])("tracking: %s is %s", (text, expected) => expect(asksToTrack(text)).toBe(expected));

test.each([
  ["review my order", true], ["Show me the bill", true], ["checkout", true],
  ["show me the menu", false], ["order a dosa", false], ["review my order and add a coke", false],
])("bill: %s is %s", (text, expected) => expect(asksForBill(text)).toBe(expected));

test("only a message about cancelling unlocks the cancel tool", () => {
  expect(mentionsCancel("please cancel my order")).toBe(true);
  expect(mentionsCancel("order radd kar do")).toBe(true);
  expect(mentionsCancel("something with radish")).toBe(false);
});

describe("which item?", () => {
  const cart = ["Kadai Paneer (Regular)", "Paneer Tikka (Large)", "Garlic Naan"];

  test("asks when two dishes fit", () => {
    expect(unclearItems("swap the paneer for something less spicy", cart)).toEqual(cart.slice(0, 2));
  });
  test.each([
    "swap the kadai paneer", "remove the naan", "remove both paneer dishes", "add more dal", "I love paneer",
  ])("does not ask: %s", (text) => expect(unclearItems(text, cart)).toEqual([]));
});

test("eval run 2: a count right before a dish is a quantity, in English and Hinglish", () => {
  expect(quantityAsked("do chicken biryani bhej do")).toBe(2);
  expect(quantityAsked("order 10 paneer biryanis for the office")).toBe(10);
  expect(quantityAsked("teen samosa")).toBe(3);
  expect(quantityAsked("something spicy under 300 that arrives in 30 minutes")).toBeUndefined();
  expect(quantityAsked("do you have dosa")).toBeUndefined();
  expect(quantityAsked("chicken biryani for two")).toBeUndefined();
  expect(quantityAsked("kuch meetha chahiye, 150 ke andar")).toBeUndefined();
});

test("eval run 3: asking for the usual", () => {
  for (const text of ["order my usual again", "my usual please", "same as last time", "repeat my last order"]) {
    expect(asksForUsual(text)).toBe(true);
  }
  for (const text of ["unusual dessert", "usually I eat dosa"]) expect(asksForUsual(text)).toBe(false);
});

describe("eval run 5: ask or act", () => {
  test.each([
    "jain food, gluten free",
    "a dessert under 150",
    "kuch meetha chahiye, 150 ke andar",
    "order something spicy under 300 that arrives in 30 minutes",
    "chicken biryani for two",
    "get me a light jain lunch",
  ])("%j says what to get, so Genie acts", (text) => {
    expect(saysWhatToGet(text)).toBe(true);
  });

  test.each([
    "something nice", // no hint: one question is right
    "I'm hungry",
    "show me dessert places", // browsing, not ordering
    "Dosa Junction 7 ka menu dikhao",
    "is the paneer spicy?", // a question to answer
    "make it spicy", // which dish "it" is may be unclear
    "swap that for something milder",
    "swap the paneer for something less spicy", // an edit: the old dish must go too
    "tell me a food fact",
  ])("%j is left to the AI, which may ask", (text) => {
    expect(saysWhatToGet(text)).toBe(false);
  });
});

describe("eval run 6: a swap that must be milder", () => {
  test.each(["swap the paneer for something less spicy", "make it milder", "kuch kam teekha do", "something not so spicy instead"])(
    "%j asks for less spice",
    (text) => expect(wantsMilder(text)).toBe(true),
  );
  test.each(["swap the paneer for something spicier", "one spicy paneer dish please", "swap the dosa for idli"])(
    "%j does not",
    (text) => expect(wantsMilder(text)).toBe(false),
  );
});

describe("a message made only of limits (26 Dec)", () => {
  test("reads diet, allergies, price, time and spice", () => {
    expect(limitsOnly("jain food, gluten free")).toEqual({ diet: "jain", avoid_allergens: ["gluten"] });
    expect(limitsOnly("get me a light jain lunch")).toEqual({ diet: "jain" });
    expect(limitsOnly("something spicy under 300 that arrives in 30 minutes")).toEqual({
      min_spice: 3, max_price: 300, max_eta_minutes: 30,
    });
    expect(limitsOnly("a vegetarian dinner without dairy under 350")).toEqual({
      diet: "veg", avoid_allergens: ["dairy"], max_price: 350,
    });
    expect(limitsOnly("something mild and veg under ₹200")).toEqual({ max_spice: 2, max_price: 200, diet: "veg" });
    expect(limitsOnly("no peanuts, I'm vegan")).toEqual({ avoid_allergens: ["peanut", "dairy", "egg"], diet: "veg" });
  });

  test("is undefined when the message names a dish or cuisine, or gives no limit", () => {
    for (const text of [
      "chicken biryani for two", "chinese food, I am allergic to soy", "egg fried rice please", "a dessert under 150",
      "kuch meetha chahiye, 150 ke andar", "mujhe ek masala dosa chahiye, zyada teekha nahi", "healthy food under 300",
      "something nice", "I'm hungry", "make it two",
    ]) {
      expect(limitsOnly(text), text).toBeUndefined();
    }
  });
});

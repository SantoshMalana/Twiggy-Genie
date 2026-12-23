import { expect, test } from "vitest";
import { spiceWords } from "../app/_ui/marks";

test("spice levels 0 to 5 read as words with chillies, matching the Mild and Spicy filters", () => {
  expect([0, 1, 2, 3, 4, 5].map((level) => spiceWords(level))).toEqual([
    { word: "Not spicy", chillies: 0 },
    { word: "Mild", chillies: 1 },
    { word: "Mild", chillies: 1 },
    { word: "Spicy", chillies: 2 },
    { word: "Spicy", chillies: 2 },
    { word: "Very spicy", chillies: 3 },
  ]);
});

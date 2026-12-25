import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hasPattern, soundHintProblems } from "./sound-hints.mjs";

const cards = [
  { sublevel: "A1.1", lemma: "Tür", plural: "Türen" },
  { sublevel: "A2.2", lemma: "für" },
  { sublevel: "B1.1", lemma: "Gebühr" },
];
const hint = (over = {}) => ({ id: "u", patterns: ["ü"], examples: ["für", "Tür"], ...over });
const problems = (...hints: object[]) => soundHintProblems({ hints }, cards);

describe("sound hints", () => {
  it("accepts lemmas and plurals taught in A1 and A2", () => {
    expect(problems(hint({ examples: ["für", "Türen"] }))).toEqual([]);
  });

  it("rejects a word first taught after A2", () => {
    expect(problems(hint({ examples: ["für", "Gebühr"] }))).toEqual(["u: Gebühr is not in the A1 or A2 vocabulary"]);
  });

  it("rejects the same pattern in the same position, not in another one", () => {
    expect(problems(hint(), hint({ id: "v" }))).toEqual(["v: pattern ü is also in u"]);
    expect(problems(hint(), hint({ id: "v", position: "start", examples: [] }))).toEqual([]);
  });

  it.each([
    ["Stadt", "st", "start", true],
    ["Herbst", "st", "start", false],
    ["Tag", "g", "end", true],
    ["gut", "g", "end", false],
    ["sie", "s", "beforeVowel", true],
    ["lesen", "s", "beforeVowel", true],
    ["Gemüse", "s", "beforeVowel", true],
    ["essen", "s", "beforeVowel", false],
    ["Erbse", "s", "beforeVowel", false],
    ["Haus", "s", "beforeVowel", false],
  ])("finds %s / %s at %s: %s", (word, pattern, position, found) => {
    expect(hasPattern(word, pattern, position)).toBe(found);
  });

  it("covers the sounds the issue names", () => {
    const { hints } = JSON.parse(readFileSync("curriculum/sounds/hints.json", "utf8"));
    expect(hints.map((h: { id: string }) => h.id)).toEqual(
      expect.arrayContaining([
        "u-umlaut", "o-umlaut", "a-umlaut", "ich-laut", "ach-laut", "r", "vowel-length",
        "final-devoicing", "z", "ei-ie", "s-before-vowel", "sp-st",
      ]),
    );
  });
});

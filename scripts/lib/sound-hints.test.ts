import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchSounds, soundHintProblems } from "./sound-hints.mjs";

const { hints } = JSON.parse(readFileSync("curriculum/sounds/hints.json", "utf8"));
const applied = (word: string) => matchSounds(word, hints).map((m: { id: string }) => m.id);

const cards = [
  { sublevel: "A1.1", lemma: "Tür", plural: "Türen" },
  { sublevel: "A2.2", lemma: "für" },
  { sublevel: "B1.1", lemma: "Gebühr" },
];
const hint = (over = {}) => ({ id: "u", patterns: ["ü"], examples: ["für", "Tür"], ...over });
const problems = (...list: object[]) => soundHintProblems({ hints: list }, cards);

describe("the sound hint file check", () => {
  it("accepts lemmas and plurals taught in A1 and A2", () => {
    expect(problems(hint({ examples: ["für", "Türen"] }))).toEqual([]);
  });

  it("rejects a word first taught after A2", () => {
    expect(problems(hint({ examples: ["für", "Gebühr"] }))).toEqual(["u: Gebühr is not in the A1 or A2 vocabulary"]);
  });

  it("rejects the same pattern in the same position, not in another one", () => {
    expect(problems(hint(), hint({ id: "v", examples: [] }))).toEqual(["v: pattern ü is also in u"]);
    expect(problems(hint(), hint({ id: "v", position: "start", examples: [] }))).toEqual([]);
  });
});

describe("matching", () => {
  const one = (pattern: string, position?: string) => [{ id: "x", patterns: [pattern], position }];

  it.each([
    ["Stadt", "st", "start", true],
    ["Herbst", "st", "start", false],
    ["Tag", "g", "end", true],
    ["gut", "g", "end", false],
    ["sie", "s", "beforeVowel", true],
    ["lesen", "s", "beforeVowel", true],
    ["essen", "s", "beforeVowel", false],
    ["Erbse", "s", "beforeVowel", false],
    ["Haus", "s", "beforeVowel", false],
  ])("finds %s / %s at %s: %s", (word, pattern, position, found) => {
    expect(matchSounds(word, one(pattern, position)).length > 0).toBe(found);
  });

  it("drops only a match that lies inside an exception", () => {
    const list = [{ id: "x", patterns: ["ee"], exceptions: ["bee"] }];
    expect(matchSounds("beenden", list)).toEqual([]);
    expect(matchSounds("Teebeere", list)).toEqual([{ id: "x", start: 1, end: 3 }]);
  });

  it("keeps the longer match, then the earlier one, then the hint listed first", () => {
    const h = (id: string, pattern: string, position?: string) => ({ id, patterns: [pattern], position });
    const ids = (word: string, list: object[]) => matchSounds(word, list).map((m: { id: string }) => m.id);
    expect(ids("auch", [h("short", "uc"), h("long", "uch")])).toEqual(["long"]);
    expect(ids("ziehen", [h("later", "eh"), h("earlier", "ie")])).toEqual(["earlier"]);
    expect(ids("st", [h("first", "st"), h("second", "st", "start")])).toEqual(["first"]);
  });

  it("matches each word of a phrase on its own", () => {
    expect(applied("Guten Tag")).toContain("final-devoicing");
  });

  it.each([
    ["chs", "buchstabieren Sprechstunde Bauchschmerzen nachsehen"],
    ["ei-ie", "vierzehn vierzig Viertel vielleicht Familie Spanien Argentinien offiziell Karriere"],
    ["eu-aeu", "Museum Ingenieur beurteilen"],
    ["ng", "Angebot Angabe ungefähr eingeben angenehm Orange Studiengruppe"],
    ["ig-ending", "Bahnsteig Teig Zweig"],
    ["s-before-vowel", "Hausaufgabe Hausarbeit Tagesordnung Transaktion"],
    ["w", "Interview Software"],
    ["vowel-length", "beenden beeilen Gehalt Behörde"],
    ["ich-laut", "Branche Recherche Orchester"],
    ["ach-laut", "Coach Bachelor"],
  ])("gives no %s hint where it would be wrong", (id, words) => {
    for (const word of words.split(" ")) expect(applied(word), word).not.toContain(id);
  });

  it.each([
    ["chs", "sechs wachsen wechseln Fuchs"],
    ["ei-ie", "drei vier Spiel ziehen Beziehung studieren"],
    ["ng", "lang Wohnung Hunger Eingang"],
    ["vowel-length", "Jahr gehen Idee"],
    ["s-before-vowel", "sie lesen"],
    ["w", "wie Wasser"],
  ])("gives the %s hint where it is right", (id, words) => {
    for (const word of words.split(" ")) expect(applied(word), word).toContain(id);
  });

  it("says ie, not eh, in ziehen and Beziehung", () => {
    expect(applied("ziehen")).not.toContain("vowel-length");
    expect(applied("Beziehung")).not.toContain("vowel-length");
  });

  it("covers the sounds the issue names", () => {
    expect(hints.map((h: { id: string }) => h.id)).toEqual(
      expect.arrayContaining([
        "u-umlaut", "o-umlaut", "a-umlaut", "ich-laut", "ach-laut", "r", "vowel-length",
        "final-devoicing", "z", "ei-ie", "s-before-vowel", "sp-st",
      ]),
    );
  });
});

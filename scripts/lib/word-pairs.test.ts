import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { changedPairs, judgedWith, pairProblems, unjudgedPairs } from "./word-pairs.mjs";

const card = (id: string, en: string[], es: string[], pos = "adverb") => ({ id, pos, translations: { en, es } });
const cardsOf = (...cards: ReturnType<typeof card>[]) => new Map(cards.map((c) => [c.id, c]));
const nothing = { pairs: [], notAccepted: [] };

describe("pairProblems", () => {
  const cards = cardsOf(card("v-a", [], []), card("v-b", [], []), card("v-c", [], [], "noun"));
  const pair = (a: string, b: string) => ({ a, b });

  it("finds nothing wrong with two cards of one word class", () => {
    expect(pairProblems({ pairs: [pair("v-a", "v-b")], notAccepted: [] }, cards)).toEqual([]);
  });

  it.each([
    [[pair("v-a", "v-x")], [], "v-x is not in curriculum/"],
    [[], [pair("v-x", "v-a")], "v-x is not in curriculum/"],
    [[pair("v-a", "v-a")], [], "paired with itself"],
    [[pair("v-a", "v-c")], [], "different word classes"],
    [[pair("v-a", "v-b"), pair("v-b", "v-a")], [], "listed twice"],
    [[pair("v-a", "v-b")], [pair("v-b", "v-a")], "listed twice"],
  ])("reports pairs %j and not accepted %j: %s", (pairs, notAccepted, problem) => {
    expect(pairProblems({ pairs, notAccepted }, cards)).toEqual([expect.stringContaining(problem)]);
  });
});

describe("changedPairs", () => {
  const a = card("v-a", ["often"], ["a menudo"]);
  const b = card("v-b", ["often"], ["mucho"]);
  const judged = judgedWith(a, b);
  const data = { pairs: [{ a: "v-b", b: "v-a", judged }], notAccepted: [] };

  it("is quiet while both cards are translated as they were judged, in either order", () => {
    expect(judgedWith(b, a)).toBe(judged);
    expect(changedPairs(data, cardsOf(a, b))).toEqual([]);
  });

  it.each([
    ["English", card("v-b", ["frequently"], ["mucho"])],
    ["Spanish", card("v-b", ["often"], ["muchas veces"])],
  ])("reports a pair when the %s of one card changes", (_, changed) => {
    expect(changedPairs(data, cardsOf(a, changed))).toEqual(["v-a + v-b"]);
    expect(changedPairs({ pairs: [], notAccepted: data.pairs }, cardsOf(a, changed))).toEqual(["v-a + v-b"]);
  });
});

describe("unjudgedPairs", () => {
  const often = card("v-oft", ["often"], ["a menudo"]);

  it("reports a new card that could be a pair, in a fixed order", () => {
    const frequently = card("v-haeufig", ["frequent", "often (formal)"], ["frecuente", "A  menudo"]);
    expect(unjudgedPairs(nothing, cardsOf(often, frequently))).toEqual(["v-haeufig + v-oft"]);
  });

  it.each(["pairs", "notAccepted"])("does not report one that is in %s, in either order", (list) => {
    const data = { ...nothing, [list]: [{ a: "v-oft", b: "v-haeufig" }] };
    expect(unjudgedPairs(data, cardsOf(often, card("v-haeufig", ["often"], ["a menudo"])))).toEqual([]);
  });

  it.each([
    ["only English", card("v-x", ["often"], ["mucho"])],
    ["only Spanish", card("v-x", ["much"], ["a menudo"])],
    ["another word class", card("v-x", ["often"], ["a menudo"], "adjective")],
  ])("does not report a card that shares %s", (_, other) => {
    expect(unjudgedPairs(nothing, cardsOf(often, other))).toEqual([]);
  });

  it("finds nothing unjudged or changed in today's curriculum", () => {
    // The sublevel files only: curriculum/shared/ holds no cards.
    const files = readdirSync("curriculum").filter((file) => file.endsWith(".json"));
    const vocabulary = files.flatMap(
      (file) => JSON.parse(readFileSync(`curriculum/${file}`, "utf8")).vocabulary,
    );
    const cards = new Map(vocabulary.map((c) => [c.id, c]));
    const data = JSON.parse(readFileSync("data/word-pairs/pairs.json", "utf8"));
    expect(unjudgedPairs(data, cards)).toEqual([]);
    expect(pairProblems(data, cards)).toEqual([]);
    expect(changedPairs(data, cards)).toEqual([]);
  });
});

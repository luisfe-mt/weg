import { describe, expect, it } from "vitest";
import data from "../../data/word-pairs/pairs.json";
import { listSublevels } from "./curriculum";
import type { VocabularyItem } from "./types";
import { isPair, pairCheck } from "./word-pairs";

const vocabulary = listSublevels().flatMap((s) => s.vocabulary);
const card = (lemma: string): VocabularyItem => {
  const found = vocabulary.find((v) => v.lemma === lemma);
  if (!found) throw new Error(`no ${lemma} in curriculum/`);
  return found;
};

describe("the word pairs", () => {
  it("holds the 236 checked pairs, and every judged candidate once", () => {
    expect(data.pairs).toHaveLength(236);
    expect(data.notAccepted).toHaveLength(1130 - 236);
  });

  it.each([
    ["oft", "häufig"],
    ["Firma", "Unternehmen"],
    ["anfangen", "beginnen"],
    ["darin", "drin"],
  ])("accepts %s and %s, in either order", (a, b) => {
    expect(isPair(card(a), card(b))).toBe(true);
    expect(isPair(card(b), card(a))).toBe(true);
  });

  it.each([
    ["worum", "worüber"],
    ["Bezug", "Referenz"],
    ["Hauptstadt", "Kapital"],
    ["Interesse", "Zins"],
    ["Erweiterung", "Ausweitung"],
    ["ausbauen", "ausweiten"],
  ])("does not accept %s and %s", (a, b) => {
    expect(isPair(card(a), card(b))).toBe(false);
  });

  it("is not transitive", () => {
    expect(isPair(card("nur"), card("lediglich"))).toBe(true);
    expect(isPair(card("lediglich"), card("bloß"))).toBe(true);
    expect(isPair(card("nur"), card("bloß"))).toBe(false);
  });

  it("goes by card, not by word", () => {
    const check = pairCheck([{ a: "v-nur", b: "v-lediglich" }]);
    expect(check(card("nur"), card("lediglich"))).toBe(true);
    // Another card of the same word is not in the list.
    expect(check({ ...card("nur"), id: "v-nur-particle" }, card("lediglich"))).toBe(false);
  });
});

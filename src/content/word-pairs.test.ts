import { describe, expect, it } from "vitest";
import data from "../../data/word-pairs/pairs.json";
import { germanForm, gradeTyped } from "../engine/scheduler";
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

  it.each([
    ["oft", "häufig"],
    ["Firma", "das Unternehmen"],
    ["anfangen", "beginnen"],
  ])("lets gradeTyped call the right word on the %s card right: %s", (lemma, typed) => {
    const grade = gradeTyped(card(lemma), typed, new Set(), vocabulary, isPair);
    expect(grade).toHaveProperty("otherWord");
    expect(grade).not.toHaveProperty("rating");
  });

  it("leaves gradeTyped no other way to take two words for the same", () => {
    // Same translations in curriculum/, but the list does not hold them.
    expect(gradeTyped(card("Interesse"), "der Zins", new Set(), vocabulary, isPair)).toEqual({
      rating: "again",
      reasons: [],
    });
  });

  it("has every listed pair accepted by gradeTyped, both ways, but for two spellings of one adverb", () => {
    const byId = new Map(vocabulary.map((v) => [v.id, v]));
    const notTaken = data.pairs
      .flatMap(({ a, b }) => [
        [a, b],
        [b, a],
      ])
      .filter(([own, other]) => {
        const grade = gradeTyped(byId.get(own!)!, germanForm(byId.get(other!)!), new Set(), vocabulary, isPair);
        return !("otherWord" in grade && grade.otherWord.id === other);
      });
    // These stay "nearly right" (a typo), as two spellings of one word.
    expect(notTaken.map(([own]) => own).sort()).toEqual(["v-darin", "v-drin", "v-gern", "v-gerne", "v-vorn", "v-vorne"]);
  }, 30_000);

  it("goes by card, not by word", () => {
    const check = pairCheck([{ a: "v-nur", b: "v-lediglich" }]);
    expect(check(card("nur"), card("lediglich"))).toBe(true);
    // Another card of the same word is not in the list.
    expect(check({ ...card("nur"), id: "v-nur-particle" }, card("lediglich"))).toBe(false);
  });
});

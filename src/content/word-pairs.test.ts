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
  it("holds the 379 checked pairs, and every judged candidate once", () => {
    expect(data.pairs).toHaveLength(379);
    expect(data.notAccepted).toHaveLength(1843 - 379);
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

  it("has every listed pair accepted by gradeTyped, both ways, listed spellings included", () => {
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
    expect(notTaken).toEqual([]);
  }, 30_000);

  it.each([
    ["gern", "gerne"],
    ["vorn", "vorne"],
    ["darin", "drin"],
  ])("counts %s and %s as right on each other's card", (one, two) => {
    for (const [own, typed] of [[one, two], [two, one]] as const) {
      const others = new Set([one, two]);
      expect(gradeTyped(card(own), typed, others, vocabulary, isPair)).toEqual({ otherWord: card(typed) });
    }
  });

  it("says where German Wiktionary does not call the two words synonyms", () => {
    const related = data.pairs.flatMap((p) => ("relation" in p ? [[p.a, p.b, p.relation]] : []));
    expect(related).toEqual([
      ["v-darin", "v-drin", "side-form"],
      ["v-genehmigen", "v-bewilligen", "related-meaning"],
      ["v-abfahren", "v-losfahren", "related-meaning"],
      ["v-circa", "v-zirka", "side-form"],
      ["v-gesondert", "v-separat", "related-meaning"],
      ["v-dulden", "v-hinnehmen", "related-meaning"],
      ["v-ausschlaggebend", "v-massgeblich", "related-meaning"],
    ]);
    expect(data.sources.wiktionary.attribution).toContain("relation");
  });

  it("knows every noun declined like an adjective", () => {
    const flagged = vocabulary.filter((v) => v.pos === "noun" && v.adjectival).map((v) => v.lemma);
    expect(flagged).toHaveLength(34);
    expect(flagged).toEqual(expect.arrayContaining(["Geflüchteter", "Vorgesetzter", "Arbeitsloser", "Vortragende"]));
  });

  it("goes by card, not by word", () => {
    const check = pairCheck([{ a: "v-nur", b: "v-lediglich" }]);
    expect(check(card("nur"), card("lediglich"))).toBe(true);
    // Another card of the same word is not in the list.
    expect(check({ ...card("nur"), id: "v-nur-particle" }, card("lediglich"))).toBe(false);
  });
});

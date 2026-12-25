import { describe, expect, it } from "vitest";
import type { VocabularyItem } from "@/content/types";
import type { LemmaTables } from "@/ports/lemma-source";
import { baseWords, countWords, findItems, splitText, type Word } from "./words";

const verb = (lemma: string, separable = false) =>
  ({ lemma, pos: "verb", verb: { separable } }) as VocabularyItem;
const vocabulary = [
  verb("sehen"),
  verb("ansehen", true),
  verb("nehmen"),
  verb("annehmen", true),
  verb("gehen"),
  verb("vorgehen", true),
  verb("sich freuen"),
  { lemma: "nach", pos: "preposition" },
  { lemma: "Haus", pos: "noun", plural: "Häuser" },
  { lemma: "bald", pos: "adverb" },
] as VocabularyItem[];

const entry = { rank: 1, perMillion: 1, pos: [] as string[], genders: [], plurals: [] };
const tables: LemmaTables = {
  lemmas: new Map([
    ...["sehen", "nehmen", "gehen", "kommen"].map((l) => [l, { ...entry, pos: ["verb"] as string[] }] as const),
    ...["Essen", "essen", "morgen"].map((l) => [l, entry] as const),
    ...["nach", "vor", "an"].map((l) => [l, { ...entry, pos: ["prep"] as string[] }] as const),
  ]),
  forms: new Map([
    ["sehe", ["sehen"]],
    ["kommt", ["kommen"]],
    ["geht", ["gehen"]],
    ["nimmt", ["nehmen"]],
    ["gehe", ["gehen"]],
    ["freue", ["freuen"]],
  ]),
};

const words = (text: string) =>
  splitText(text)
    .flat(2)
    .filter((part): part is Word => typeof part !== "string");
const find = (text: string, written: string) =>
  findItems(words(text).find((w) => w.text === written)!, tables, vocabulary).map((v) => v.lemma);

describe("separable verbs", () => {
  it.each([
    ["Ich sehe das Haus an der Ecke.", "sehe", ["sehen"]],
    ["Er nimmt das Buch an der Kasse.", "nimmt", ["nehmen"]],
    ["Ich sehe das Haus an.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das an, sagt er.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das an und warte.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das an (heute).", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das an – morgen.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das an - morgen.", "sehe", ["ansehen", "sehen"]],
    ["Ich gehe vor und nach der Arbeit.", "gehe", ["gehen"]],
    // The guards of the coverage check hold on a tap too.
    ["Ich sehe das von hier an.", "sehe", ["sehen"]],
    ["Ich sehe am 3. Mai das Haus an.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe z. B. das Haus an.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das ___ an ___ Haus.", "sehe", ["sehen"]],
    ["Ich sehe das und er an.", "sehe", ["ansehen", "sehen"]],
    ["Ich sehe das und er geht an.", "sehe", ["sehen"]],
    // The prefix of another clause does not belong to this verb.
    ["Ich sehe, er kommt an.", "sehe", ["sehen"]],
  ])("%s", (text, written, expected) => {
    expect(find(text, written)).toEqual(expected);
  });
});

describe("countWords", () => {
  it("counts numbers, not a lone dash", () => {
    expect(countWords("Ich bin 25 – und du?")).toBe(5);
  });
});

describe("the separable flag", () => {
  it("offers no joined verb that the vocabulary does not call separable", () => {
    const sentence = words("Ich sehe das an.");
    expect(findItems(sentence[1]!, tables, [verb("ansehen", false)])).toEqual([]);
  });
});

describe("splitText", () => {
  it("shows the full stops it does not end a sentence at", () => {
    const shown = splitText("Dr. Weber kommt um 6.30 Uhr, z. B. heute.")[0]!;
    expect(shown.map((chunk) => chunk.map((p) => (typeof p === "string" ? p : p.text)).join("")).join(" ")).toBe(
      "Dr. Weber kommt um 6.30 Uhr, z. B. heute.",
    );
    expect(words("Dr. Weber kommt.").map((w) => w.sentenceStart)).toEqual([true, false, false]);
  });
});

describe("findItems", () => {
  it("finds a capitalised word at the start of a sentence without the tables", () => {
    expect(find("Bald.", "Bald")).toEqual(["bald"]);
    expect(find("Komm. Bald.", "Bald")).toEqual(["bald"]);
    expect(find("Komm Bald", "Bald")).toEqual([]);
  });

  it("finds a noun by its plural and a reflexive verb without sich", () => {
    expect(find("Die Häuser.", "Häuser")).toEqual(["Haus"]);
    expect(find("Ich freue mich.", "freue")).toEqual(["sich freuen"]);
  });
});

describe("a form with several base words", () => {
  it("offers every card it may be, and saves none by itself", () => {
    const both: LemmaTables = { lemmas: tables.lemmas, forms: new Map([["gehört", ["gehören", "hören"]]]) };
    const sentence = words("Er hat gehört.");
    expect(findItems(sentence[2]!, both, [verb("gehören"), verb("hören")]).map((v) => v.lemma)).toEqual([
      "gehören",
      "hören",
    ]);
  });
});

describe("the order of the cards", () => {
  it("puts the most frequent base word first", () => {
    const often: LemmaTables = {
      lemmas: new Map([
        ["gehören", { ...entry, perMillion: 1 }],
        ["hören", { ...entry, perMillion: 9 }],
      ]),
      forms: new Map([["gehört", ["gehören", "hören"]]]),
    };
    const sentence = words("Er hat gehört.");
    expect(findItems(sentence[2]!, often, [verb("gehören"), verb("hören")]).map((v) => v.lemma)).toEqual(["hören", "gehören"]);
  });
});

describe("baseWords", () => {
  const base = (text: string, written: string) => baseWords(words(text).find((w) => w.text === written)!, tables);

  it("reads the form table, and takes a base word as itself", () => {
    expect(base("ich sehe", "sehe")).toEqual(["sehen"]);
    expect(base("ich will sehen", "sehen")).toEqual(["sehen"]);
    expect(base("Xylofon", "Xylofon")).toEqual([]);
  });

  it("reads a capital at the start of a sentence both ways, and inside it as written", () => {
    expect(base("Essen ist gut.", "Essen")).toEqual(["Essen", "essen"]);
    expect(base("Das Essen.", "Essen")).toEqual(["Essen"]);
    // A capital inside a sentence that no table has as written.
    expect(base("Guten Morgen.", "Morgen")).toEqual(["morgen"]);
  });
});

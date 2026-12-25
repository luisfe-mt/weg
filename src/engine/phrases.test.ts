// @vitest-environment node
// Node, to read the real word tables and the eval's loader.
import { describe, expect, it } from "vitest";
import { knownThrough, loadSpecs } from "../../evals/lib/data";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { listSublevels } from "../content/curriculum";
import { checkCoverage } from "./coverage";
import { wordsTaughtBy } from "./phrases";

const tables = loadLemmaData();
const vocabulary = listSublevels().flatMap((s) => s.vocabulary.map((v) => ({ sublevel: s.id, lemma: v.lemma })));

describe("wordsTaughtBy", () => {
  it("leaves a single word as it is", () => {
    expect(wordsTaughtBy("Grüße", tables)).toEqual(["Grüße"]);
    expect(wordsTaughtBy("E-Mail", tables)).toEqual(["E-Mail"]);
  });

  // "Wie" kept as a word of its own would take an ending: "Wie" plus "se" is "Wiese", a meadow.
  it("gives a sentence's first word as the word it is, not as one that takes endings", () => {
    expect(wordsTaughtBy("Wie geht's", tables)).toEqual(["wie", "geht", "gehen", "s"]);
    const known = new Set(vocabulary.filter((v) => v.sublevel < "A2").flatMap((v) => wordsTaughtBy(v.lemma, tables)));
    expect(checkCoverage("Die Wiese", new Set([...known, "die"]), tables).unknown).toEqual([{ lemma: "Wiese", count: 1 }]);
  });

  it("drops placeholders and punctuation", () => {
    expect(wordsTaughtBy("jdn./etw. (jdm., jds.) sich", tables)).toEqual([]);
    expect(wordsTaughtBy("unter der Bedingung, dass", tables)).toEqual(["unter", "der", "Bedingung", "dass"]);
  });

  // Every word any phrase of the curriculum makes known before a card of its own does. Read this
  // list when a phrase is added: each word in it is one the learner is taken to understand.
  it("adds these words, and no others, through the curriculum's phrases", () => {
    const seen = new Set<string>();
    const added: string[] = [];
    for (const sublevel of listSublevels()) {
      const lemmas = sublevel.vocabulary.map((v) => v.lemma);
      // A sublevel's single words are taught alongside its phrases, so they are not "added".
      lemmas.filter((lemma) => !/\s/.test(lemma)).forEach((word) => seen.add(word));
      for (const word of lemmas.filter((l) => /\s/.test(l)).flatMap((l) => wordsTaughtBy(l, tables))) {
        if (!seen.has(word)) added.push(word);
        seen.add(word);
      }
    }
    expect(added.join(" ")).toBe(
      "Guten Wiedersehen geht s Ihnen Vielen Dank Freut freuen mich Appetit Hause Gute Viele " +
        "Grüße Gruß nächste letzte Besserung Liebe Wiederhören Herzlichen herzlich Alles " +
        "geehrte ehren Damen Dame Herren freundlichen Grüßen zur Betracht einen eine im " +
        "Gegenzug einigen das den bedenken roter Faden ins ausreden Kontra Zeilen Zeile weisen " +
        "Augenhöhe Tellerrand",
    );
  });

  it("is the rule the evals use", () => {
    const expected = new Set(
      vocabulary.filter((v) => v.sublevel < "A2.2").flatMap((v) => wordsTaughtBy(v.lemma, tables)),
    );
    expect(knownThrough("A2.1", loadSpecs())).toEqual(expected);
  });
});

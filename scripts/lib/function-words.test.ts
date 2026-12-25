import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain Node module shared with the content scripts; it has no type declarations.
import { untaughtFunctionWords } from "./function-words.mjs";
// @ts-expect-error -- as above.
import { parseForms, parseFrequency } from "./lemma.mjs";

const data = {
  lemmas: parseFrequency(
    ["rank\tlemma\tper_million\tpos\tgenders\tplurals", "1\ttrotz\t10\tprep\t\t", "2\tRegen\t5\tnoun\tm\t", "3\tmit\t20\tprep\t\t", "4\tdamit\t9\tadv,conj\t\t"].join("\n"),
  ),
  forms: parseForms("form\tlemmas\ndamit\tmit|damit"),
};

const spec = (id: string, lemmas: string[], german: Partial<Record<"example" | "correct" | "quote", string>> = {}) => ({
  id,
  vocabulary: lemmas.map((lemma) => ({ lemma })),
  grammar: [
    {
      id: `g-${id}`,
      examples: german.example ? [{ de: german.example }] : [],
      typicalErrors: german.correct ? [{ wrong: "trotz", correct: german.correct }] : [],
      explanation: { en: german.quote ? `It's like this: '${german.quote}'.` : "" },
    },
  ],
});

describe("untaughtFunctionWords", () => {
  it.each(["example", "correct", "quote"] as const)("finds a word in the %s of a grammar point", (place) => {
    expect(untaughtFunctionWords([spec("A", [], { [place]: "trotz Regen" })], data)).toEqual([
      { word: "trotz", sublevel: "A", pointId: "g-A", listedIn: undefined },
    ]);
  });

  it("is not satisfied by another base word of the same form", () => {
    expect(untaughtFunctionWords([spec("A", ["mit"], { example: "damit" })], data)).toMatchObject([{ word: "damit" }]);
  });

  it("does not take a capitalised noun for the preposition spelt like it", () => {
    const zeit = { ...data, lemmas: parseFrequency("rank\tlemma\tper_million\tpos\tgenders\tplurals\n1\tzeit\t1\tprep\t\t\n2\tZeit\t9\tnoun\tf\t") };
    expect(untaughtFunctionWords([spec("A", ["Zeit"], { example: "die Zeit" })], zeit)).toEqual([]);
  });

  it("knows the conjunctions the tables lack", () => {
    expect(untaughtFunctionWords([spec("A", [], { example: "obgleich" })], data)).toMatchObject([{ word: "obgleich" }]);
  });

  it("says which later sublevel lists it", () => {
    const found = untaughtFunctionWords([spec("A", [], { example: "Trotz Regen." }), spec("B", ["trotz"])], data);
    expect(found).toMatchObject([{ word: "trotz", sublevel: "A", listedIn: "B" }]);
  });

  it("accepts a word of the same or an earlier sublevel", () => {
    expect(untaughtFunctionWords([spec("A", ["trotz"]), spec("B", [], { example: "trotz Regen" })], data)).toEqual([]);
    expect(untaughtFunctionWords([spec("A", ["trotz"], { example: "trotz Regen" })], data)).toEqual([]);
  });
});

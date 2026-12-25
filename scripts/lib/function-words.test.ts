import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain Node module shared with the content scripts; it has no type declarations.
import { untaughtFunctionWords } from "./function-words.mjs";
// @ts-expect-error -- as above.
import { parseForms, parseFrequency } from "./lemma.mjs";

const data = {
  lemmas: parseFrequency(
    ["rank\tlemma\tper_million\tpos\tgenders\tplurals", "1\ttrotz\t10\tprep\t\t", "2\tRegen\t5\tnoun\tm\t"].join("\n"),
  ),
  forms: parseForms("form\tlemmas"),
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

  it("says which later sublevel lists it", () => {
    const found = untaughtFunctionWords([spec("A", [], { example: "Trotz Regen." }), spec("B", ["trotz"])], data);
    expect(found).toMatchObject([{ word: "trotz", sublevel: "A", listedIn: "B" }]);
  });

  it("accepts a word of the same or an earlier sublevel", () => {
    expect(untaughtFunctionWords([spec("A", ["trotz"]), spec("B", [], { example: "trotz Regen" })], data)).toEqual([]);
    expect(untaughtFunctionWords([spec("A", ["trotz"], { example: "trotz Regen" })], data)).toEqual([]);
  });
});

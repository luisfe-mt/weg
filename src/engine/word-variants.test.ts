import { describe, expect, it } from "vitest";
import type { VocabularyItem } from "../content/types";
import { gradeTyped } from "./scheduler";

// Only an adverb has two spellings that are one word (gern, gerne; darin, drin). In any other
// word class the same difference makes another word, which must be reported as one.
describe("a final -e or dar- in a word that is not an adverb", () => {
  const word = (lemma: string, pos: "adjective" | "preposition"): VocabularyItem => ({
    id: `v-${lemma}`,
    lemma,
    pos,
    sublevel: "A2.2",
    frequencyRank: 1,
    translations: { en: ["x"], es: ["x"] },
    example: { de: "x", en: "x", es: "x" },
  });

  it.each([
    ["leise", "leis", "adjective"],
    ["darum", "drum", "preposition"],
  ] as const)("reports %s and %s as two words, both ways round", (one, two, pos) => {
    for (const [own, typed] of [[one, two], [two, one]] as const) {
      const [item, other] = [word(own, pos), word(typed, pos)];
      expect(gradeTyped(item, typed, new Set(), [item, other], () => true)).toEqual({ otherWord: other });
    }
  });
});

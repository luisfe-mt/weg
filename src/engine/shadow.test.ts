import { describe, expect, it } from "vitest";
import type { GrammarPoint, VocabularyItem } from "../content/types";
import type { Card } from "../ports/card-store";
import { createFixedClock } from "../test/fakes/clock";
import { exampleShadowLines } from "./shadow";

// The fake clock stands at 15 Jan 2026, 10:00 local.
const clock = createFixedClock();

const point = (...examples: string[]) => ({ examples: examples.map((de) => ({ de, en: "e", es: "e" })) }) as GrammarPoint;
const word = (id: string, de: string) => ({ id, example: { de, en: "e", es: "e" } }) as VocabularyItem;
const card = (itemId: string, lastReview: string | null) => ({ itemId, lastReview }) as Card;

const TODAY = point("Eins.", "Zwei.");
const FIRST = point("Alt eins.", "Alt zwei.");
const LAST = point("Neu eins.", "Neu zwei.");
const base = { grammar: TODAY, earlierGrammar: [FIRST, LAST], vocabulary: [], cards: [] };

describe("exampleShadowLines", () => {
  it("takes the first 5 examples of today's point", () => {
    const many = point("A.", "B.", "C.", "D.", "E.", "F.");
    expect(exampleShadowLines({ ...base, grammar: many }, clock)).toEqual(["A.", "B.", "C.", "D.", "E."]);
  });

  it("fills up with the points already taught, those taught last first", () => {
    expect(exampleShadowLines(base, clock)).toEqual(["Eins.", "Zwei.", "Neu eins.", "Neu zwei.", "Alt eins."]);
  });

  it("starts with the point taught last on a day without one", () => {
    expect(exampleShadowLines({ ...base, grammar: undefined }, clock)).toEqual([
      "Neu eins.",
      "Neu zwei.",
      "Alt eins.",
      "Alt zwei.",
    ]);
  });

  it("then takes the examples of the words reviewed today, in the order of the content", () => {
    const vocabulary = [word("a", "Wort a."), word("b", "Wort b."), word("c", "Wort c."), word("d", "Wort d.")];
    const cards = [
      card("c", "2026-01-15T09:05:00.000Z"),
      card("a", "2026-01-15T09:01:00.000Z"),
      card("b", "2026-01-14T09:00:00.000Z"),
      card("d", null),
    ];
    expect(exampleShadowLines({ grammar: TODAY, earlierGrammar: [], vocabulary, cards }, clock)).toEqual([
      "Eins.",
      "Zwei.",
      "Wort a.",
      "Wort c.",
    ]);
  });

  it("repeats no line", () => {
    expect(exampleShadowLines({ ...base, grammar: point("Neu eins.", "Neu eins.") }, clock)).toEqual([
      "Neu eins.",
      "Neu zwei.",
      "Alt eins.",
      "Alt zwei.",
    ]);
  });

  it("takes only what the reading text rules would take: sentences of 15 words or fewer, without a dash", () => {
    const long = `${Array(16).fill("Wort").join(" ")}.`;
    const grammar = point(long, "– Wirklich? Nein, noch nicht.");
    expect(exampleShadowLines({ ...base, grammar, earlierGrammar: [] }, clock)).toEqual(["Wirklich?", "Nein, noch nicht."]);
  });

  it("has nothing to give without a point and without words", () => {
    expect(exampleShadowLines({ grammar: undefined, earlierGrammar: [], vocabulary: [], cards: [] }, clock)).toEqual([]);
  });
});

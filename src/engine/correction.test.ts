import { describe, expect, it } from "vitest";
import type { CoachOutput, L1 } from "../ports/ai-gateway";
import type { GrammarMatch } from "../ports/grammar-check";
import { mergeCorrections } from "./correction";

const clock = { now: () => new Date("2026-03-01T09:30:00.000Z"), localDay: () => ({ key: "2026-03-01", utcOffsetMinutes: 60 }) };

type CoachError = CoachOutput["errors"][number];

const coach = (wrong: string, right: string, tag: CoachError["tag"] = "case"): CoachError => ({
  wrong,
  right,
  tag,
  hint: `hint for ${wrong}`,
  rule: `rule for ${right}`,
});

const lt = (offset: number, length: number, change: Partial<GrammarMatch> = {}): GrammarMatch => ({
  offset,
  length,
  message: "Meldung",
  replacements: ["x"],
  ruleId: "RULE",
  categoryId: "GRAMMAR",
  ...change,
});

/** A LanguageTool match on the first `words` in the text. */
const on = (text: string, words: string, change: Partial<GrammarMatch> = {}) =>
  lt(text.indexOf(words), words.length, change);

function merge(
  text: string,
  errors: CoachError[] | undefined,
  matches: GrammarMatch[] | undefined,
  lang: L1 = "en",
) {
  const result = mergeCorrections(text, errors, matches, { lang, sublevelId: "A2.2", clock });
  if (result.kind !== "feedback") throw new Error(result.kind);
  return result;
}

const apple = "Ich habe ein Apfel.";

describe("aligning the Coach with LanguageTool", () => {
  it("marks an error both found as sure and shows it once, with the Coach's words", () => {
    const { shown, more } = merge(apple, [coach("ein", "einen")], [on(apple, "ein Apfel")]);
    expect(shown).toStrictEqual([
      {
        offset: 9,
        length: 3,
        wrong: "ein",
        tag: "case",
        status: "sure",
        hint: "hint for ein",
        right: "einen",
        rule: "rule for einen",
      },
    ]);
    expect(more).toBe(0);
  });

  it("marks what only one of them found as unsure", () => {
    const text = "Ich habe ein Apfel gegesen.";
    const { shown, log } = merge(text, [coach("ein", "einen")], [on(text, "gegesen", { categoryId: "TYPOS" })]);
    expect(shown.map((c) => [c.wrong, c.status])).toEqual([
      ["ein", "unsure"],
      ["gegesen", "unsure"],
    ]);
    expect(log).toEqual([]);
  });

  it("does not take a neighbouring match for the same error", () => {
    // The match ends where the Coach's words begin, and the other way round.
    const before = merge(apple, [coach("ein", "einen")], [lt(4, 5)]);
    const after = merge(apple, [coach("habe", "hatte")], [lt(8, 4)]);
    for (const { shown } of [before, after]) expect(shown.map((c) => c.status)).toEqual(["unsure", "unsure"]);
  });

  it("shows one item when a Coach error covers two matches", () => {
    const { shown } = merge(apple, [coach("ein Apfel", "einen Apfel")], [lt(9, 3), lt(13, 5)]);
    expect(shown).toMatchObject([{ wrong: "ein Apfel", status: "sure" }]);
  });

  it("keeps two Coach errors that overlap each other", () => {
    const { shown } = merge(apple, [coach("ein Apfel", "einen Apfel"), coach("ein", "einen")], []);
    expect(shown.map((c) => c.wrong)).toEqual(["ein Apfel", "ein"]);
  });

  it("finds whole words, not the same letters inside another word", () => {
    const text = "Mein Freund hat ein Hund.";
    expect(merge(text, [coach("ein", "einen")], []).shown[0]).toMatchObject({ offset: 16 });
    const start = "Er hat einen Hund und ein Katze.";
    expect(merge(start, [coach("ein", "eine")], []).shown[0]).toMatchObject({ offset: 22 });
    // Umlauts are letters, and digits belong to their number.
    expect(merge("Müll ll", [coach("ll", "l")], []).shown[0]).toMatchObject({ offset: 5 });
    expect(merge("Um 2012 um 12 Uhr", [coach("12", "13")], []).shown[0]).toMatchObject({ offset: 11 });
  });

  it("finds a part of a word when the text has it nowhere as a whole word", () => {
    expect(merge("Das Haustürr.", [coach("rr", "r")], []).shown[0]).toMatchObject({ offset: 10 });
  });

  it("takes the repetition that LanguageTool flagged too", () => {
    const text = "Ich sehe der Mann und der Hund.";
    const { shown } = merge(text, [coach("der", "den")], [lt(text.lastIndexOf("der"), 3)]);
    expect(shown).toMatchObject([{ offset: 22, status: "sure" }]);
    expect(shown).toHaveLength(1);
  });

  it("gives repeated errors one repetition each, and drops one too many", () => {
    const text = "Ich sehe der Mann und der Hund.";
    const thrice = [coach("der", "den"), coach("der", "den"), coach("der", "den")];
    expect(merge(text, thrice, []).shown.map((c) => c.offset)).toEqual([9, 22]);
  });

  it("counts offsets as LanguageTool does after umlauts and emoji", () => {
    const text = "Schöne Grüße 😀👍 über ein Apfel.";
    const offset = text.indexOf("ein");
    const { shown } = merge(text, [coach("ein", "einen")], [lt(offset, 3)]);
    expect(shown).toMatchObject([{ offset, wrong: "ein", status: "sure" }]);
    expect(merge(text, undefined, [lt(offset, 3)]).shown[0]?.wrong).toBe("ein");
  });

  it.each([
    ["words that are not in the text", coach("einem", "einen")],
    ["no words at all", coach("", "einen")],
    ["a fix that changes nothing", coach("ein", "ein")],
  ])("drops a Coach error with %s", (_name, error) => {
    expect(merge(apple, [error], []).shown).toEqual([]);
  });
});

describe("LanguageTool alone on a place", () => {
  it.each(["STYLE", "TYPOGRAPHY", "REDUNDANCY", "COLLOQUIALISMS", "REGIONALISM", "GENDER_NEUTRALITY"])(
    "drops a %s match",
    (categoryId) => {
      const result = merge(apple, [], [on(apple, "ein", { categoryId })]);
      expect(result).toMatchObject({ shown: [], more: 0 });
    },
  );

  it("drops a whitespace rule in any category", () => {
    const match = on(apple, "ein", { ruleId: "COMMA_PARENTHESIS_WHITESPACE", categoryId: "PUNCTUATION" });
    expect(merge(apple, [], [match]).shown).toEqual([]);
  });

  it("does not let a dropped match make a Coach error sure", () => {
    const { shown, log } = merge(apple, [coach("ein", "einen")], [on(apple, "ein", { categoryId: "STYLE" })]);
    expect(shown).toMatchObject([{ status: "unsure" }]);
    expect(log).toEqual([]);
  });

  it.each([
    ["TYPOS", "spelling"],
    ["CASING", "spelling"],
    ["COMPOUNDING", "spelling"],
    ["CONFUSED_WORDS", "lexical"],
    ["PUNCTUATION", "punctuation"],
    ["GRAMMAR", "grammar"],
    ["SOMETHING_NEW", "grammar"],
  ])("tags a %s match as %s", (categoryId, tag) => {
    expect(merge(apple, [], [on(apple, "ein", { categoryId })]).shown[0]?.tag).toBe(tag);
  });

  it.each([
    ["en", "Grammar. LanguageTool: Meldung", "Check the grammar here."],
    ["es", "Gramática. LanguageTool: Meldung", "Revisa la gramática aquí."],
  ] as const)("speaks the learner's language (%s) without giving the fix in the hint", (lang, rule, hint) => {
    const match = on(apple, "ein", { replacements: ["einen", "eines"] });
    expect(merge(apple, undefined, [match], lang).shown).toMatchObject([{ hint, right: "einen", rule }]);
  });

  it("has no fix when LanguageTool offers none, and an empty one when the words must go", () => {
    expect(merge(apple, [], [on(apple, "ein", { replacements: [] })]).shown[0]?.right).toBeUndefined();
    expect(merge(apple, [], [on(apple, "ein", { replacements: [""] })]).shown[0]?.right).toBe("");
  });
});

describe("choosing what to show", () => {
  const text = "a b c d e f g h";

  it("shows the 3 most severe and counts the rest", () => {
    const tags = ["punctuation", "spelling", "gender", "case", "verb-form", "word-order", "lexical"] as const;
    const errors = tags.map((tag, i) => coach(text.split(" ")[i]!, "z", tag));
    const all = merge(text, errors, []);
    expect(all.shown.map((c) => c.tag)).toEqual(["lexical", "word-order", "verb-form"]);
    expect(all.more).toBe(4);
    // And the order further down, three at a time.
    expect(merge(text, errors.slice(0, 4), []).shown.map((c) => c.tag)).toEqual(["case", "gender", "spelling"]);
    expect(merge(text, errors.slice(0, 3), []).shown.map((c) => c.tag)).toEqual(["gender", "spelling", "punctuation"]);
  });

  it("ranks LanguageTool's unnamed grammar after gender and before spelling", () => {
    const errors = [coach("a", "z", "spelling"), coach("b", "z", "gender")];
    expect(merge(text, errors, [on(text, "c")]).shown.map((c) => c.tag)).toEqual(["gender", "grammar", "spelling"]);
  });

  it("puts a sure error before an unsure one of the same kind, then goes by position", () => {
    const errors = [coach("e", "z"), coach("c", "z"), coach("a", "z")];
    expect(merge(text, errors, [on(text, "e")]).shown.map((c) => c.wrong)).toEqual(["e", "a", "c"]);
  });
});

describe("the error log", () => {
  it("gets every sure error, also the ones counted as more, and no unsure one", () => {
    const text = "a b c d e";
    const errors = ["a", "b", "c", "d", "e"].map((word) => coach(word, "z"));
    const { log, more } = merge(text, errors, [on(text, "a"), on(text, "b"), on(text, "c"), on(text, "d")]);
    expect(more).toBe(2);
    expect(log.map((e) => e.wrong)).toEqual(["a", "b", "c", "d"]);
    expect(log[0]).toStrictEqual({
      at: "2026-03-01T09:30:00.000Z",
      source: "coach",
      sublevelId: "A2.2",
      tags: ["case"],
      wrong: "a",
      right: "z",
    });
  });
});

describe("a source that is missing or silent", () => {
  it("shows LanguageTool alone as unsure when the Coach is unavailable", () => {
    const result = merge(apple, undefined, [on(apple, "ein")]);
    expect(result.shown).toMatchObject([{ wrong: "ein", status: "unsure" }]);
    expect(result.log).toEqual([]);
  });

  it("shows the Coach alone as unsure when LanguageTool is unavailable", () => {
    const result = merge(apple, [coach("ein", "einen")], undefined);
    expect(result.shown).toMatchObject([{ wrong: "ein", status: "unsure" }]);
    expect(result.log).toEqual([]);
  });

  it("says there is no feedback now when both are unavailable", () => {
    const context = { lang: "en", sublevelId: "A2.2", clock } as const;
    expect(mergeCorrections(apple, undefined, undefined, context)).toStrictEqual({ kind: "no-feedback" });
  });

  it.each([
    ["both found nothing", [], []],
    ["only the Coach answered, with nothing", [], undefined],
    ["only LanguageTool answered, with nothing", undefined, []],
  ])("gives empty feedback when %s", (_name, errors, matches) => {
    expect(merge(apple, errors, matches)).toStrictEqual({ kind: "feedback", shown: [], more: 0, log: [] });
  });
});

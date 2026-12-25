import { describe, expect, it, vi } from "vitest";
import type { CoachOutput, L1 } from "../ports/ai-gateway";
import type { GrammarMatch } from "../ports/grammar-check";
import { mergeCorrections, placeOf } from "./correction";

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

/** A LanguageTool match on the first `words` that proposes these instead. */
const fix = (text: string, words: string, ...replacements: string[]) => on(text, words, { replacements });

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

const statuses = (shown: ReturnType<typeof merge>["shown"]) => shown.map((c) => [c.wrong, c.right, c.status]);

describe("aligning the Coach with LanguageTool", () => {
  it("marks an error both fix alike as sure and shows it once, with the Coach's words", () => {
    const { shown, more } = merge(apple, [coach("ein", "einen")], [fix(apple, "ein Apfel", "einen Apfel")]);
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

  const man = "Ich helfe der Mann.";

  it("shows one unsure item naming both suggestions when the two fixes differ", () => {
    const { shown, more, log } = merge(man, [coach("der", "den")], [fix(man, "der Mann", "dem Mann")]);
    expect(shown).toStrictEqual([
      {
        offset: 10,
        length: 3,
        wrong: "der",
        tag: "case",
        status: "unsure",
        hint: "hint for der",
        right: "den",
        rule: "rule for den",
        languageToolSays: [{ wrong: "der Mann", right: "dem Mann" }],
      },
    ]);
    expect(more).toBe(0);
    expect(log).toEqual([]);
  });

  it("counts a disagreement once, so it takes one of the three places", () => {
    const text = "Ich helfe der Mann mit ein Ball und das Hund.";
    const errors = [coach("der", "den"), coach("ein", "einen"), coach("das", "die")];
    const matches = [fix(text, "der", "dem"), fix(text, "ein", "einem"), fix(text, "das", "dem")];
    const { shown, more } = merge(text, errors, matches);
    expect(shown.map((c) => c.wrong)).toEqual(["der", "ein", "das"]);
    expect(more).toBe(0);
  });

  it("names the suggestion that changes the same words, not one that changes more", () => {
    const { shown } = merge(man, [coach("der", "den")], [fix(man, "der Mann", "des Mannes", "dem Mann")]);
    expect(shown.map((c) => c.languageToolSays)).toEqual([[{ wrong: "der Mann", right: "dem Mann" }]]);
  });

  it("names every match that differs on the Coach's words", () => {
    const text = "Ich habe ein Apfl.";
    const { shown } = merge(text, [coach("ein Apfl", "einen Apfel")], [fix(text, "ein", "eine"), fix(text, "Apfl", "Apfels")]);
    expect(shown.map((c) => c.languageToolSays)).toEqual([
      [
        { wrong: "ein", right: "eine" },
        { wrong: "Apfl", right: "Apfels" },
      ],
    ]);
  });

  it("is unsure when another match differs, even if one agrees", () => {
    const matches = [fix(man, "der", "den"), fix(man, "der Mann", "dem Mann")];
    const { shown, log } = merge(man, [coach("der", "den")], matches);
    expect(shown.map((c) => [c.status, c.languageToolSays?.length])).toEqual([["unsure", 1]]);
    expect(log).toEqual([]);
  });

  it("is unsure when LanguageTool lists several case forms and one is the Coach's", () => {
    const match = fix(man, "der Mann", "dem Mann", "den Mann", "des Mannes");
    const { shown, log } = merge(man, [coach("der Mann", "den Mann")], [match]);
    expect(statuses(shown)).toEqual([["der Mann", "den Mann", "unsure"]]);
    expect(shown[0]).not.toHaveProperty("languageToolSays");
    // Both see a mistake there, so its kind is logged, and no form.
    expect(log).toMatchObject([{ wrong: "der Mann", right: "", unconfirmed: true }]);
    expect(log[0]?.tags).toHaveLength(1);
  });

  it("logs nothing unconfirmed when another match contradicts the Coach", () => {
    const matches = [fix(man, "der Mann", "dem Mann", "den Mann"), lt(man.indexOf("der"), 3, { categoryId: "TYPOS", replacements: ["die"] })];
    expect(merge(man, [coach("der Mann", "den Mann")], matches).log).toEqual([]);
  });

  it("logs nothing unconfirmed when the grammar match does not list the Coach's fix", () => {
    const matches = [fix(man, "der Mann", "dem Mann", "des Mannes")];
    expect(merge(man, [coach("der Mann", "den Mann")], matches).log).toEqual([]);
  });

  it("is sure when a grammar match's replacements all come to the same fix", () => {
    const { shown } = merge(apple, [coach("ein", "einen")], [fix(apple, "ein Apfel", "einen Apfel", "einen  Apfel", "ein Apfel")]);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it.each(["TYPOS", "MULTITOKEN_SPELLING", "CASING", "COMPOUNDING", "CONFUSED_WORDS", "PUNCTUATION"])(
    "is sure when any one of several %s replacements is the Coach's",
    (categoryId) => {
      const match = on(apple, "ein", { categoryId, replacements: ["eine", "einen", "einem"] });
      const { shown, log } = merge(apple, [coach("ein", "einen")], [match]);
      expect(statuses(shown)).toEqual([["ein", "einen", "sure"]]);
      expect(log).toHaveLength(1);
    },
  );

  it.each([
    ["words in another order", "Ich rauche.", "Ich rauche", "Ich rauche nicht mehr", "rauche", "rauche mehr nicht"],
    ["a word more", "Ich mag das.", "mag das", "mag sehr sehr das", "mag", "mag sehr"],
    ["a word less", "Ich mag das.", "mag das", "mag sehr das", "mag", "mag sehr sehr"],
  ])("is unsure when the two add %s", (_name, text, wrong, right, words, replacement) => {
    const { shown, log } = merge(text, [coach(wrong, right)], [fix(text, words, replacement)]);
    expect(shown.map((c) => [c.status, c.languageToolSays])).toEqual([["unsure", [{ wrong: words, right: replacement }]]]);
    expect(log).toEqual([]);
  });

  it("is sure when both add the same words in the same order", () => {
    const text = "Ich rauche.";
    const { shown } = merge(text, [coach("Ich rauche", "Ich rauche nicht mehr")], [fix(text, "rauche", "rauche nicht mehr")]);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it.each([
    ["no replacement", []],
    ["a replacement that changes nothing", ["ein"]],
  ])("keeps a match with %s beside the Coach error, both unsure", (_name, replacements) => {
    const { shown, log } = merge(apple, [coach("ein", "einen")], [on(apple, "ein", { replacements })]);
    expect(shown.map((c) => c.status)).toEqual(["unsure", "unsure"]);
    expect(log).toEqual([]);
  });

  it("keeps a typo that the Coach's fix does not settle", () => {
    const text = "Ich habe gekauft ein Apfl.";
    const move = coach("gekauft ein Apfl", "ein Apfl gekauft", "word-order");
    const { shown } = merge(text, [move], [fix(text, "Apfl", "Apfel")]);
    expect(statuses(shown)).toEqual([
      ["gekauft ein Apfl", "ein Apfl gekauft", "unsure"],
      ["Apfl", "Apfel", "unsure"],
    ]);
  });

  it("takes both matches into a fix that also moves a word, without showing them again", () => {
    const text = "Ich habe gekauft ein Apfl.";
    const all = coach("habe gekauft ein Apfl", "habe einen Apfel gekauft", "word-order");
    const { shown, log } = merge(text, [all], [fix(text, "ein", "einen"), fix(text, "Apfl", "Apfel")]);
    expect(statuses(shown)).toEqual([["habe gekauft ein Apfl", "habe einen Apfel gekauft", "unsure"]]);
    expect(log).toEqual([]);
  });

  it("still sees a word form behind a capital letter when a word has also moved", () => {
    const text = "Ich habe gekauft ein apfl.";
    const all = coach("habe gekauft ein apfl", "habe einen Apfel gekauft", "word-order");
    const { shown } = merge(text, [all], [fix(text, "ein", "einen"), fix(text, "apfl", "Apfel")]);
    expect(shown).toHaveLength(1);
    expect(shown[0]).not.toHaveProperty("languageToolSays");
  });

  it("does not take removing a word for replacing it by another", () => {
    const text = "Ich komme von Kolumbien.";
    const { shown } = merge(text, [coach("von", "aus", "lexical")], [fix(text, "von ", "")]);
    expect(shown.map((c) => [c.right, c.status, c.languageToolSays])).toEqual([
      ["aus", "unsure", [{ wrong: "von ", right: "" }]],
    ]);
  });

  it("reads a doubled word as removed, also inside a longer fix", () => {
    const text = "Er hat ein einen Bal.";
    const longer = coach("ein einen Bal", "einen Ball");
    const { shown } = merge(text, [longer], [fix(text, "ein einen", "einen")]);
    expect(statuses(shown)).toEqual([["ein einen Bal", "einen Ball", "unsure"]]);
    expect(shown[0]).not.toHaveProperty("languageToolSays");
  });

  it("does not let a capital letter swallow the word order or another word", () => {
    const text = "Heute ich gehe mit mein Freund.";
    const { shown, log } = merge(
      text,
      [coach("ich", "Ich", "spelling")],
      [fix(text, "ich gehe", "gehe ich"), fix(text, "mein", "meinem")],
    );
    expect(statuses(shown)).toEqual([
      ["ich gehe", "gehe ich", "unsure"],
      ["mein", "meinem", "unsure"],
      ["ich", "Ich", "unsure"],
    ]);
    expect(log).toEqual([]);
  });

  it("takes one match into a longer Coach fix that does what it proposes, but stays unsure", () => {
    const text = "Ich habe ein Apfl.";
    const both = coach("ein Apfl", "einen Apfel");
    const { shown, log } = merge(text, [both], [fix(text, "Apfl", "Apfel")]);
    expect(statuses(shown)).toEqual([["ein Apfl", "einen Apfel", "unsure"]]);
    expect(log).toEqual([]);
  });

  it("is sure when two matches together say what the Coach said in one", () => {
    const text = "Ich habe ein Apfl.";
    const { shown } = merge(
      text,
      [coach("ein Apfl", "einen Apfel")],
      [fix(text, "ein", "einen"), fix(text, "Apfl", "Apfel")],
    );
    expect(statuses(shown)).toEqual([["ein Apfl", "einen Apfel", "sure"]]);
  });

  it("does not add up two matches that would add the same word twice", () => {
    const text = "der den";
    const matches = [fix(text, "der", "den mehr"), fix(text, "den", "mehr der")];
    const { shown, log } = merge(text, [coach("der den", "den mehr der")], matches);
    expect(shown.map((c) => c.status)).toEqual(["unsure"]);
    expect(log).toEqual([]);
  });

  it("is sure when two matches propose the same part and a third the rest", () => {
    const text = "Ich habe ein Apfl.";
    const matches = [fix(text, "ein", "einen"), fix(text, "ein", "einen"), fix(text, "Apfl", "Apfel")];
    const { shown } = merge(text, [coach("ein Apfl", "einen Apfel")], matches);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it("is sure when one match gives the whole fix and another a part of it", () => {
    const text = "Ich habe ein Apfl.";
    const matches = [fix(text, "ein Apfl", "einen Apfel"), fix(text, "Apfl", "Apfel")];
    const { shown } = merge(text, [coach("ein Apfl", "einen Apfel")], matches);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it("counts added words afresh at each place", () => {
    const text = "Ich gehe heute Kino.";
    const both = coach("gehe heute Kino", "gehe auch heute ins Kino", "lexical");
    const matches = [fix(text, "gehe", "gehe auch"), fix(text, "Kino", "ins Kino")];
    const { shown } = merge(text, [both], matches);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it("does not take adding a word before for changing the word itself", () => {
    const { shown } = merge(apple, [coach("ein", "einen")], [fix(apple, "ein", "noch ein")]);
    expect(shown.map((c) => [c.right, c.languageToolSays])).toEqual([
      ["einen", undefined],
      ["noch ein", undefined],
    ]);
  });

  it("is not sure when two overlapping parts leave some of the fix out", () => {
    const text = "a b c d";
    const matches = [fix(text, "a b", "e f"), fix(text, "b c", "f g")];
    const { shown } = merge(text, [coach("a b c d", "e f g h")], matches);
    expect(shown.map((c) => c.status)).toEqual(["unsure"]);
  });

  it("does not add up two replacements of one match", () => {
    const text = "Ich habe ein Apfl.";
    const match = on(text, "ein Apfl", { categoryId: "TYPOS", replacements: ["einen Apfl", "ein Apfel"] });
    const { shown } = merge(text, [coach("ein Apfl", "einen Apfel")], [match]);
    expect(shown.map((c) => c.status)).toEqual(["unsure"]);
  });

  it("counts the replacement that agrees most", () => {
    const text = "Ich habe ein Apfl.";
    const match = on(text, "ein Apfl", { categoryId: "TYPOS", replacements: ["einen Apfl", "einen Apfel"] });
    const { shown } = merge(text, [coach("ein Apfl", "einen Apfel")], [match]);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it("keeps a match that changes more than the Coach did", () => {
    const text = "Ich habe ein Apfl.";
    const { shown } = merge(text, [coach("ein", "einen")], [fix(text, "ein Apfl", "einen Apfel")]);
    expect(statuses(shown)).toEqual([
      ["ein", "einen", "unsure"],
      ["ein Apfl", "einen Apfel", "unsure"],
    ]);
  });

  it.each([
    ["a removed word", "Ich bin ein Student.", "ein Student", "Student", "ein ", ""],
    ["an added comma", "Ich weiß dass er kommt.", "weiß dass", "weiß, dass", "weiß", "weiß,"],
    ["an added word", "Ich versuche das lernen.", "das lernen", "das zu lernen", "lernen", "zu lernen"],
    ["a moved word", "Ich nicht verstehe das.", "nicht verstehe das", "verstehe das nicht", "Ich nicht verstehe das", "Ich verstehe das nicht"],
    ["two words joined", "Die Haus Tür ist zu.", "Haus Tür", "Haustür", "Haus Tür", "Haustür"],
  ])("sees the same German in %s quoted differently", (_name, text, wrong, right, words, replacement) => {
    const { shown } = merge(text, [coach(wrong, right)], [fix(text, words, replacement)]);
    expect(shown.map((c) => c.status)).toEqual(["sure"]);
  });

  it("sees an added word from a match of no length", () => {
    const text = "Ich versuche das lernen.";
    const match = lt(text.indexOf("lernen"), 0, { replacements: ["zu "] });
    expect(merge(text, [coach("das lernen", "das zu lernen")], [match]).shown[0]?.status).toBe("sure");
  });

  it("does not take a match on another word for agreement", () => {
    const { shown } = merge(apple, [coach("ein", "einen")], [fix(apple, "habe", "hatte")]);
    expect(shown.map((c) => c.status)).toEqual(["unsure", "unsure"]);
  });

  it("is not sure of a fix that LanguageTool makes on another repetition", () => {
    const text = "Er ist in in Berlin.";
    const { shown } = merge(text, [coach("in in", "in", "lexical")], [fix(text, "Berlin", "Bern")]);
    expect(shown.map((c) => c.status)).toEqual(["unsure", "unsure"]);
  });

  it.each([
    ["contained one second", [coach("ein Apfel", "einen Apfel"), coach("ein", "einen")]],
    ["contained one first", [coach("ein", "einen"), coach("ein Apfel", "einen Apfel")]],
  ])("counts one mistake once, with the %s", (_name, errors) => {
    const { shown, more, log } = merge(apple, errors, [fix(apple, "ein", "einen")]);
    expect(shown).toHaveLength(1);
    expect(more).toBe(0);
    expect(log).toHaveLength(1);
  });

  it("counts a mistake the Coach quoted twice in different lengths once, as the longer fix", () => {
    const text = "Ich habe ein Apfl.";
    const { shown } = merge(text, [coach("ein", "einen"), coach("ein Apfl", "einen Apfel")], []);
    expect(shown.map((c) => c.wrong)).toEqual(["ein Apfl"]);
  });

  it("keeps two Coach errors that overlap but change different things", () => {
    const { shown } = merge(apple, [coach("ein Apfel", "ein Apfl"), coach("ein", "einen")], []);
    expect(shown.map((c) => c.wrong)).toEqual(["ein Apfel", "ein"]);
  });

  it.each(["ein", "mein", "inen"])("never finds %s inside another word", (wrong) => {
    expect(merge("Ich sehe meinen.", [coach(wrong, "x")], []).shown).toEqual([]);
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

  const twice = "Ich sehe der Mann und der Hund.";

  it("takes the repetition that LanguageTool fixes alike, past one it flagged for something else", () => {
    const matches = [fix(twice, "der", "die"), lt(twice.lastIndexOf("der"), 3, { replacements: ["den"] })];
    const { shown } = merge(twice, [coach("der", "den")], matches);
    expect(shown.map((c) => [c.offset, c.status])).toEqual([
      [22, "sure"],
      [9, "unsure"],
    ]);
  });

  it("takes the repetition that LanguageTool flagged when no fix agrees", () => {
    const { shown } = merge(twice, [coach("der", "den")], [lt(22, 3, { replacements: ["dem"] })]);
    expect(shown.map((c) => c.offset)).toEqual([22]);
  });

  it("does not count a match that only touches a repetition as flagging it", () => {
    for (const touching of [lt(18, 4), lt(25, 4)]) {
      const { shown } = merge(twice, [coach("der", "den")], [touching]);
      expect(shown.find((c) => c.right === "den")?.offset).toBe(9);
    }
  });

  it("gives repeated errors one repetition each, and drops one too many", () => {
    const thrice = [coach("der", "den"), coach("der", "den"), coach("der", "den")];
    expect(merge(twice, thrice, []).shown.map((c) => c.offset)).toEqual([9, 22]);
  });

  it("counts offsets as LanguageTool does after umlauts and emoji", () => {
    const text = "Schöne Grüße 😀👍 über ein Apfel.";
    const offset = text.indexOf("ein");
    const match = lt(offset, 3, { replacements: ["einen"] });
    const { shown } = merge(text, [coach("ein", "einen")], [match]);
    expect(shown).toMatchObject([{ offset, wrong: "ein", status: "sure" }]);
    expect(merge(text, undefined, [match]).shown[0]?.wrong).toBe("ein");
  });

  it("refuses decomposed text instead of finding no errors in it", () => {
    const typed = "Ich mag die Äpfel nicht.".normalize("NFD");
    const errors = [coach("Äpfel", "Birnen")];
    expect(() => merge(typed, errors, [])).toThrow("NFC");
    expect(merge(typed.normalize("NFC"), errors, []).shown).toHaveLength(1);
  });

  it.each([
    ["words that are not in the text", coach("einem", "einen")],
    ["no words at all", coach("", "einen")],
    ["a fix that changes nothing", coach("ein", "ein")],
    ["a fix that only changes spacing", coach("ein Apfel.", "ein  Apfel .")],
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
    const { shown, log } = merge(apple, [coach("ein", "einen")], [on(apple, "ein", { categoryId: "STYLE", replacements: ["einen"] })]);
    expect(shown).toMatchObject([{ status: "unsure" }]);
    expect(log).toEqual([]);
  });

  it.each([
    ["TYPOS", "spelling"],
    ["CASING", "spelling"],
    ["COMPOUNDING", "spelling"],
    ["CONFUSED_WORDS", "lexical"],
    ["PUNCTUATION", "punctuation"],
    ["HILFESTELLUNG_KOMMASETZUNG", "punctuation"],
    ["GRAMMAR", "grammar"],
    ["SOMETHING_NEW", "grammar"],
  ])("tags a %s match as %s", (categoryId, tag) => {
    expect(merge(apple, [], [on(apple, "ein", { categoryId })]).shown[0]?.tag).toBe(tag);
  });

  it.each(["en", "es"] as const)("explains in the learner's language (%s), never with LanguageTool's German", (lang) => {
    const categories = ["CONFUSED_WORDS", "TYPOS", "PUNCTUATION", "GRAMMAR"];
    const seen = categories.map((categoryId) => {
      const match = on(apple, "ein", { categoryId, replacements: ["einen", "eines"] });
      const [item] = merge(apple, undefined, [match], lang).shown;
      expect(item?.right).toBe("einen");
      expect(`${item?.hint} ${item?.rule}`).not.toMatch(/Meldung|einen/);
      return item;
    });
    const names = {
      en: ["Word choice:", "Spelling:", "Punctuation:", "Grammar:"],
      es: ["Elección de palabra:", "Ortografía:", "Puntuación:", "Gramática:"],
    }[lang];
    seen.forEach((c, i) => expect(c?.rule.startsWith(names[i]!)).toBe(true));
    expect(new Set(seen.map((c) => c?.hint)).size).toBe(4);
  });

  it.each([
    ["en", "such as a word form, the word order or a comma"],
    ["es", "falta o sobra"],
  ] as const)("says in %s that a grammar mistake may also be something missing", (lang, part) => {
    expect(merge(apple, undefined, [on(apple, "ein")], lang).shown[0]?.rule).toContain(part);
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

  it("puts a severe unsure error before a mild sure one", () => {
    const errors = [coach("a", "z", "punctuation"), coach("b", "z", "lexical")];
    expect(merge(text, errors, [fix(text, "a", "z")]).shown.map((c) => [c.wrong, c.status])).toEqual([
      ["b", "unsure"],
      ["a", "sure"],
    ]);
  });

  it("puts a sure error before an unsure one of the same kind, then goes by position", () => {
    const errors = [coach("e", "z"), coach("c", "z"), coach("a", "z")];
    expect(merge(text, errors, [fix(text, "e", "z")]).shown.map((c) => c.wrong)).toEqual(["e", "a", "c"]);
  });
});

describe("the error log", () => {
  it("gets every sure error, also the ones counted as more, and no unsure one", () => {
    const text = "a b c d e";
    const errors = ["a", "b", "c", "d", "e"].map((word) => coach(word, "z"));
    const { log, more } = merge(text, errors, ["a", "b", "c", "d"].map((word) => fix(text, word, "z")));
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
    expect(merge(apple, errors, matches)).toStrictEqual({ kind: "feedback", shown: [], more: 0, unplaced: 0, log: [] });
  });
});

describe("a hint and the answer", () => {
  const hinted = (hint: string, wrong: string, right: string, tag: CoachError["tag"] = "case") => ({
    ...coach(wrong, right, tag),
    hint,
  });
  const shownHint = (text: string, error: CoachError, lang: L1 = "en") =>
    merge(text, [error], [], lang).shown[0]?.hint;

  it.each([
    ["the corrected phrase", "weil ich muss arbeiten", "weil ich arbeiten muss", "Escribe: weil ich arbeiten muss."],
    ["it in other capitals and punctuation", "weil ich muss arbeiten", "weil ich arbeiten muss", "Write “Weil ich, arbeiten muss”!"],
    ["only the new word order", "weil ich muss arbeiten", "weil ich arbeiten muss", "End with arbeiten muss."],
    ["only the new word", "ein Apfel", "einen Apfel", "You need einen here."],
    ["only the new word in capitals", "ein Apfel", "einen Apfel", "Not ein: EINEN."],
    ["an added word", "gehe Kino", "gehe ins Kino", "Something like ins is missing."],
    ["the phrase left after removing a word", "zu zu gehen", "zu gehen", "Just zu gehen."],
    ["the new capital letter", "das haus", "das Haus", "Nouns: Haus."],
    ["the new comma", "Ich weiß dass", "Ich weiß, dass", "Write: ich weiß, dass."],
    ["a removed comma", "Heute, gehe", "Heute gehe", "Write it as heute gehe."],
  ])("is replaced when it gives %s", (_name, wrong, right, hint) => {
    expect(shownHint(wrong + ".", hinted(hint, wrong, right))).toBe("Check the case here.");
  });

  it.each([
    ["an article the learner wrote too", "ein Apfl", "ein Apfel", "Look at the noun after ein."],
    ["the learner's own words", "weil ich muss arbeiten", "weil ich arbeiten muss", "In “weil ich muss arbeiten”, where is the verb?"],
    ["a doubled word", "sehr sehr", "sehr", "You wrote sehr twice."],
    ["a doubled article before a noun", "die die Frau", "die Frau", "One die too many, before Frau."],
    ["a word in the learner's own capitals", "das haus", "das Haus", "Is haus a noun?"],
    ["the learner's words before a capital letter", "das haus", "das Haus", "Is das haus right?"],
    ["the words around a missing comma", "Ich weiß dass", "Ich weiß, dass", "Something is missing in weiß dass."],
    ["a word that only contains the answer", "ein Ball", "ei Ball", "Think of einen."],
  ])("is kept when it only has %s", (_name, wrong, right, hint) => {
    expect(shownHint(wrong + ".", hinted(hint, wrong, right))).toBe(hint);
  });

  it.each([
    ["case", "Revisa el caso."],
    ["gender", "Revisa el género del sustantivo."],
    ["word-order", "Revisa el orden de las palabras."],
    ["verb-form", "Revisa la forma del verbo."],
    ["spelling", "Revisa cómo se escribe."],
    ["punctuation", "Revisa la puntuación."],
    ["lexical", "Comprueba si esta es la palabra correcta."],
  ] as const)("becomes the general %s hint in the learner's language", (tag, general) => {
    expect(shownHint(apple, hinted("Pon einen.", "ein", "einen", tag), "es")).toBe(general);
  });

  it("does not give away another item's answer, from either checker", () => {
    const text = "Am Dienstak habe ich ein Apfel.";
    const errors = [hinted("Then write Dienstag.", "ein", "einen")];
    const { shown } = merge(text, errors, [fix(text, "Dienstak", "Dienstag")]);
    expect(shown.map((c) => c.hint)).toEqual(["Check the case here.", "Check the grammar here."]);
  });

  it("does not give away another Coach item's answer, shown or not", () => {
    const text = "a b c d";
    const errors = [hinted("Also z.", "a", "y"), coach("b", "x"), coach("c", "w"), coach("d", "z")];
    expect(merge(text, errors, []).shown[0]?.hint).toBe("Check the case here.");
  });

  it("does not give away what LanguageTool would put there instead", () => {
    const { shown } = merge(apple, [hinted("Maybe einem?", "ein", "einen")], [fix(apple, "ein", "einem")]);
    expect(shown[0]).toMatchObject({ hint: "Check the case here.", languageToolSays: [{ right: "einem" }] });
  });
});

/**
 * A search that goes round in circles never returns, so no test time limit can stop it: it fills the
 * memory instead. This stops it after far more regular expression calls than a short text can need.
 */
function withoutLooping<T>(run: () => T): T {
  const exec = RegExp.prototype.exec;
  let calls = 0;
  const spy = vi.spyOn(RegExp.prototype, "exec").mockImplementation(function (this: RegExp, text: string) {
    if (++calls > 10_000) throw new Error("the search goes round in circles");
    return exec.call(this, text);
  });
  try {
    return run();
  } finally {
    spy.mockRestore();
  }
}

describe("a remark on a character of two UTF-16 units", () => {
  it("is found across a difference in spaces", () => {
    const text = "Hi 😀  du";
    const { shown, unplaced } = withoutLooping(() => merge(text, [coach("😀 du", "😀 dir")], []));
    expect(shown).toMatchObject([{ offset: 3, length: 6 }]);
    expect(unplaced).toBe(0);
  });

  it("is counted as a repetition when it is sent twice", () => {
    const twice = [coach("😀", "🙂"), coach("😀", "🙂")];
    const { shown, unplaced } = withoutLooping(() => merge("Hi 😀 du", twice, []));
    expect(shown).toHaveLength(1);
    expect(unplaced).toBe(0);
  });

  it("does not place half an emoji inside a whole one", () => {
    expect(merge("Hi 😀  du", [coach("\uDE00 du", "x")], []).unplaced).toBe(1);
  });

  it("gets through random text with emoji, combining marks, line breaks and repeated words", () => {
    // A fixed seed, so every run makes the same texts.
    let seed = 131;
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const pieces = ["😀", "👍🏽", "𝐀", "q\u0308", "é", "du", "du", "ein", ".", " ", "  ", "\n", "\u00a0", "\t"];
    const some = (most: number) => Array.from({ length: 1 + next(most) }, () => pieces[next(pieces.length)]!);
    let placed = 0;
    for (let round = 0; round < 400; round++) {
      const parts = some(9);
      const text = parts.join("").normalize("NFC");
      const from = next(parts.length);
      // Quoted as the Coach might: from the text, sometimes with other spacing.
      const quote = parts.slice(from, from + 1 + next(4)).join("").normalize("NFC");
      const wrong = next(2) ? quote : quote.replace(/\s+/g, " ");
      const errors = [coach(wrong, `${wrong}x`), coach(wrong, `${wrong}x`), coach(some(2).join(""), "y")];
      const match = lt(0, text.length, { replacements: [some(3).join("")] });
      for (const item of withoutLooping(() => merge(text, errors, [match])).shown) {
        expect(item.offset + item.length).toBeLessThanOrEqual(text.length);
        const there = text.slice(item.offset, item.offset + item.length);
        expect(there).not.toMatch(/\p{Surrogate}/u);
        if (item.hint.startsWith("hint for")) {
          expect(there.replace(/\s+/g, " ").trim()).toBe(item.wrong.replace(/\s+/g, " ").trim());
          placed++;
        }
      }
    }
    expect(placed).toBeGreaterThan(200);
  });
});

describe("a remark that cannot be placed", () => {
  it.each([
    ["a line break", "Heute ich\ngehe."],
    ["two spaces", "Heute ich  gehe."],
  ])("is placed across %s", (_name, text) => {
    const { shown, unplaced } = merge(text, [coach("ich gehe", "gehe ich")], []);
    expect(shown).toMatchObject([{ offset: 6, length: text.indexOf(".") - 6, wrong: "ich gehe" }]);
    expect(unplaced).toBe(0);
  });

  it("still agrees with LanguageTool across a line break", () => {
    const text = "Heute ich\ngehe.";
    const match = on(text, "ich\ngehe", { replacements: ["gehe ich"] });
    expect(merge(text, [coach("ich gehe", "gehe ich")], [match]).shown[0]?.status).toBe("sure");
  });

  it("takes the place that has the very same spacing first", () => {
    const text = "a  b and a b.";
    const { shown } = merge(text, [coach("a b", "c")], [on(text, "a  b", { replacements: ["c"] })]);
    expect(shown.find((c) => c.wrong === "a b")).toMatchObject({ offset: 9, length: 3 });
  });

  it("finds every repetition across spacing, one for each remark", () => {
    const apart = merge("x\ny x\ny", [coach("x y", "z"), coach("x y", "z")], []);
    expect(apart.shown.map((c) => c.offset)).toEqual([0, 4]);
  });

  it("reads what the Coach quoted as words, not as a pattern", () => {
    const text = "Kosten (ca.\n5 Euro) sind ok?";
    expect(merge(text, [coach("(ca. 5", "(etwa 5")], []).shown[0]).toMatchObject({ offset: 7 });
    expect(merge(text, [coach("c. .", "x")], []).unplaced).toBe(1);
  });

  it("does not join or split words", () => {
    expect(merge("ab\ncd", [coach("abcd", "x")], []).unplaced).toBe(1);
    expect(merge("Ich gehe heutein Kino.", [coach("heute in", "heute ins")], []).unplaced).toBe(1);
  });

  it("takes the words across a line break when LanguageTool flags them there", () => {
    const text = "Ich gehe heim. Dann ich\ngehe heim.";
    const second = text.indexOf("ich\ngehe");
    const flagged = lt(second, "ich\ngehe".length, { replacements: ["gehe ich"] });
    expect(merge(text, [coach("ich gehe", "gehe ich")], [flagged]).shown[0]).toMatchObject({ offset: second });
    // Also with a proposal of its own, and the words that stand on one line are left alone.
    const exact = "Nun ich gehe. Dann ich\ngehe.";
    const other = lt(exact.indexOf("ich\ngehe"), 8, { replacements: ["x"] });
    expect(merge(exact, [coach("ich gehe", "gehe ich")], [other]).shown[0]).toMatchObject({ offset: 19 });
  });

  /** How often a text was split into tokens, which is twice for every place compared. */
  function splits(run: () => unknown) {
    const spy = vi.spyOn(String.prototype, "match");
    try {
      run();
      // Only the split that keeps punctuation: the hints are checked with another one.
      return spy.mock.calls.filter(([pattern]) => String(pattern).includes("|[^")).length;
    } finally {
      spy.mockRestore();
    }
  }
  const long = Array<string>(1000).fill("a").join(" ");
  const quote = long.slice(0, 999);
  const everywhere = Array.from({ length: 1000 }, (_, i) => lt(2 * i, 1, { replacements: ["o"] }));

  it.each([
    ["no match", []],
    ["a match on every word", everywhere],
  ])("limits the work for a long quote in a text that repeats one word, with %s", (_name, matches) => {
    const count = splits(() => merge(long, [coach(quote, `o ${quote.slice(2, -2)} o`)], matches));
    expect(count).toBeLessThan(100 + 2 * matches.length);
  });

  it("compares the places LanguageTool flagged before the limit cuts any off", () => {
    // So long a quote that only four places are compared, and it stands in six.
    const word = "a".repeat(2000);
    const text = Array<string>(6).fill(word).join(" ");
    const at = (i: number) => i * (word.length + 1);
    const matches = [lt(at(4), word.length, { replacements: ["x"] }), lt(at(5), word.length, { replacements: ["b"] })];
    expect(merge(text, [coach(word, "b")], matches).shown[0]).toMatchObject({ offset: at(5) });
  });

  it("finds repetitions that overlap", () => {
    const { shown } = merge("na  na  na", [coach("na na", "nein"), coach("na na", "doch")], []);
    expect(shown.map((c) => c.offset)).toEqual([0, 4]);
  });

  it.each([
    ["words that are not in the text", coach("einem", "einen")],
    ["words that are only part of a word", coach("pfel", "x")],
    ["no words at all", coach("  ", "einen")],
    ["a fix that changes nothing", coach("ein", "ein")],
  ])("counts a remark with %s", (_name, error) => {
    const { shown, unplaced, log } = merge(apple, [error, error], undefined);
    expect(shown).toEqual([]);
    expect(unplaced).toBe(2);
    expect(log).toEqual([]);
  });

  it("counts a second, different fix for words that occur once", () => {
    const { shown, unplaced } = merge(apple, [coach("ein", "einen"), coach("ein", "einem")], []);
    expect([shown.length, unplaced]).toEqual([1, 1]);
  });

  it("does not count the same remark once more, or one that another one includes", () => {
    const errors = [coach("ein", "einen"), coach("ein", "einen"), coach("ein Apfel", "einen Apfel")];
    expect(merge(apple, errors, []).unplaced).toBe(0);
  });
});

describe("placeOf", () => {
  it("counts the words before a place and names the last two, punctuation alone not counting", () => {
    const text = "Hallo - ich komme\nheute nicht.";
    expect(placeOf(text, 0)).toEqual({ words: 0, after: "" });
    expect(placeOf(text, text.indexOf("komme"))).toEqual({ words: 2, after: "Hallo ich" });
    expect(placeOf(text, text.indexOf("nicht"))).toEqual({ words: 4, after: "komme heute" });
  });
});

describe("LanguageTool's spelling categories", () => {
  it("shows a mistake in a name of several words as spelling", () => {
    const match = lt(0, 3, { categoryId: "MULTITOKEN_SPELLING" });
    const result = mergeCorrections("Nju York ist groß.", [], [match], { lang: "en", sublevelId: "A1.1", clock });
    expect(result.kind === "feedback" && result.shown.map((c) => c.tag)).toEqual(["spelling"]);
  });
});

import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { Card } from "../ports/card-store";
import type { Rating, Review } from "../ports/review-log";
import { createFixedClock } from "../test/fakes/clock";
import {
  clockLooksSetBack,
  adjectiveForms,
  cardsFor,
  germanForm,
  gradeTyped,
  ratingWhenShown,
  SHOWN_WORD_DUE_DAYS,
  knownLemmas,
  newCardsForToday,
  otherLemmas,
  review,
  type IsPair,
  shownNewCards,
  todaysNewLemmas,
  type TypedGrade,
} from "./scheduler";

const base = {
  sublevel: "A2.2" as const,
  translations: { en: ["x"], es: ["x"] },
  example: { de: "x", en: "x", es: "x" },
};
const adjective = (lemma: string, frequencyRank: number, id = `v-${lemma}`): VocabularyItem => ({
  ...base,
  id,
  lemma,
  frequencyRank,
  pos: "adjective",
});
const noun = (
  lemma: string,
  article: "der" | "die" | "das",
  plural: string | null,
  pluralOnly?: boolean,
): VocabularyItem => ({ ...base, id: `v-${lemma}`, lemma, frequencyRank: 1, pos: "noun", article, plural, pluralOnly });

const sublevel = (vocabulary: VocabularyItem[]) => ({ vocabulary }) as unknown as Sublevel;
// Listed with the rarest word first, so that only sorting gives frequency order.
const words = Array.from({ length: 25 }, (_, i) => adjective(`w${String(25 - i).padStart(2, "0")}`, 125 - i));
const course = sublevel(words);

const lemmasOf = (cards: Card[]) => [...new Set(cards.map((c) => c.lemma))];
const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `w${String(from + i).padStart(2, "0")}`);
const DAY = 24 * 60 * 60 * 1000;

/** Answers every card once, as a session does, and returns the saved cards and the log rows. */
function answerAll(cards: Card[], clock = createFixedClock(), rating: Rating = "good") {
  const results = cards.map((c) =>
    review(c, rating, clock, { item: words.find((w) => w.id === c.itemId)!, answeredBy: "self" }),
  );
  return { cards: results.map((r) => r.card), reviews: results.map((r) => r.review) };
}

describe("newCardsForToday", () => {
  const clock = createFixedClock();
  const none = new Set<string>();

  it("takes ten items in frequency order and makes a card for each direction", () => {
    const cards = newCardsForToday(course, [], none, clock, []);
    expect(lemmasOf(cards)).toEqual(numbered(1, 10));
    expect(cards).toHaveLength(20);
    expect(cards.filter((c) => c.itemId === "v-w01").map((c) => c.direction)).toEqual(["production", "recognition"]);
    expect(cards[0]).toMatchObject({
      itemId: "v-w01",
      lemma: "w01",
      state: "new",
      due: "2026-01-15T09:00:00.000Z",
      reps: 0,
      lapses: 0,
      lastReview: null,
      suspended: false,
    });
  });

  it("skips known lemmas and items that already have a card in either direction", () => {
    const [existing] = answerAll(newCardsForToday(course, [], none, clock, [])).cards;
    const cards = newCardsForToday(course, [{ ...existing!, direction: "recognition" }], new Set(["w02"]), clock, []);
    expect(lemmasOf(cards)).toEqual(numbered(3, 12));
  });

  it("breaks frequency ties by id and puts a word without a rank last", () => {
    const unranked = adjective("aaa", undefined as unknown as number);
    const tied = sublevel([unranked, adjective("b", 5, "v-2"), adjective("a", 5, "v-1"), adjective("c", 900)]);
    expect(lemmasOf(newCardsForToday(tied, [], none, clock, []))).toEqual(["a", "b", "c", "aaa"]);
  });

  it("adds nothing more in a second session on the same day", () => {
    const first = answerAll(newCardsForToday(course, [], none, clock, []));
    expect(newCardsForToday(course, first.cards, none, clock, first.reviews)).toEqual([]);
  });

  it("fills only what is left of the ten", () => {
    const first = answerAll(newCardsForToday(course, [], none, clock, []).slice(0, 8));
    const more = newCardsForToday(course, first.cards, none, clock, first.reviews);
    expect(lemmasOf(more)).toEqual(numbered(5, 10));
  });

  it("counts saved cards that were never answered against the ten", () => {
    const saved = newCardsForToday(course, [], none, clock, []);
    expect(newCardsForToday(course, saved, none, clock, [])).toEqual([]);
    // Cards the content dropped are never shown, so they must not block new ones for ever.
    const dropped = saved.map((c) => ({ ...c, suspended: true }));
    expect(lemmasOf(newCardsForToday(course, dropped, none, clock, []))).toEqual(numbered(11, 20));
  });

  it("starts a new ten at local midnight, not at UTC midnight", () => {
    // 22:30 UTC is 23:30 in Germany in winter.
    const late = createFixedClock("2026-01-15T22:30:00.000Z");
    const first = answerAll(newCardsForToday(course, [], none, late, []), late);
    expect(newCardsForToday(course, first.cards, none, late, first.reviews)).toEqual([]);
    late.advance(60 * 60 * 1000);
    expect(lemmasOf(newCardsForToday(course, first.cards, none, late, first.reviews))).toEqual(numbered(11, 20));
  });

  it("counts an item on the day it was introduced, not when its second direction is first answered", () => {
    const later = createFixedClock();
    const made = newCardsForToday(course, [], none, later, []);
    const monday = answerAll(made.filter((c) => c.direction === "production"), later);
    later.advance(DAY);
    const tuesday = answerAll(made.filter((c) => c.direction === "recognition"), later);
    const more = newCardsForToday(
      course,
      [...monday.cards, ...tuesday.cards],
      none,
      later,
      [...monday.reviews, ...tuesday.reviews],
    );
    expect(lemmasOf(more)).toEqual(numbered(11, 20));
  });

  it("does not count ordinary reviews of older cards", () => {
    const old: Review = {
      itemId: "v-old",
      direction: "production",
      rating: "good",
      at: "2026-01-15T08:00:00.000Z",
      day: "2026-01-15",
      answeredBy: "typed",
      previousState: "review",
    };
    expect(lemmasOf(newCardsForToday(course, [], none, clock, [old]))).toHaveLength(10);
  });
});

describe("new cards waiting to be shown", () => {
  const clock = createFixedClock();
  const word = (n: number) => words.find((w) => w.lemma === `w${String(n).padStart(2, "0")}`)!;
  const waiting = (n: number, due: string) => cardsFor(word(n), clock).map((c) => ({ ...c, due }));
  const started = (n: number, day = "2026-01-15"): Review => ({
    itemId: word(n).id,
    direction: "production",
    rating: "good",
    at: `${day}T08:00:00.000Z`,
    day,
    answeredBy: "self",
    previousState: "new",
  });
  // Twelve tapped words, the higher the number the longer it has waited.
  const twelve = Array.from({ length: 12 }, (_, i) =>
    waiting(i + 1, `2026-01-14T${String(23 - i).padStart(2, "0")}:00:00.000Z`),
  ).flat();

  it("makes two unanswered cards for one item", () => {
    expect(cardsFor(word(1), clock).map((c) => [c.itemId, c.direction, c.state, c.due])).toEqual([
      ["v-w01", "production", "new", "2026-01-15T09:00:00.000Z"],
      ["v-w01", "recognition", "new", "2026-01-15T09:00:00.000Z"],
    ]);
  });

  it("shows ten words, the longest waiting first", () => {
    expect(lemmasOf(shownNewCards(twelve, [], clock))).toEqual(numbered(3, 12).reverse());
    expect(todaysNewLemmas(twelve, [], clock).sort()).toEqual(numbered(3, 12));
  });

  it("takes off the words already started today, and not those of another day", () => {
    const log = [started(20), started(21), started(22, "2026-01-14")];
    expect(lemmasOf(shownNewCards(twelve, log, clock))).toHaveLength(8);
    const enough = Array.from({ length: 11 }, (_, i) => started(13 + i));
    expect(shownNewCards(twelve, enough, clock)).toEqual([]);
  });

  it("always shows the second card of a started word, outside the ten", () => {
    // Waiting longest of all, so it would take one of the ten places if it were counted.
    const [first, second] = waiting(20, "2026-01-13T08:00:00.000Z");
    const cards = [...twelve, { ...first!, state: "learning" as const }, second!];
    const shown = shownNewCards(cards, [], clock);
    expect(shown).toContainEqual(second);
    expect(lemmasOf(shown)).toHaveLength(11);
  });

  it("leaves out suspended and answered cards", () => {
    const [production, recognition] = waiting(1, "2026-01-14T09:00:00.000Z");
    const cards = [{ ...production!, suspended: true }, { ...recognition!, suspended: true }];
    expect(shownNewCards(cards, [], clock)).toEqual([]);
    expect(todaysNewLemmas(cards, [started(1)], clock)).toEqual([]);
    expect(shownNewCards([{ ...production!, state: "review" }], [], clock)).toEqual([]);
  });

  it("counts a word first answered today as new today, and an old one not", () => {
    const answered = waiting(1, "2026-01-14T09:00:00.000Z").map((c) => ({ ...c, state: "learning" as const }));
    expect(todaysNewLemmas(answered, [started(1)], clock)).toEqual(["w01"]);
    expect(todaysNewLemmas(answered, [started(1, "2026-01-14")], clock)).toEqual([]);
  });
});

describe("review", () => {
  const item = noun("Antrag", "der", "Anträge");
  const production = () => newCardsForToday(sublevel([item]), [], new Set(), createFixedClock(), [])[0]!;
  const answer = { item, answeredBy: "typed" as const, typed: "die Antrag" };

  /** A card that has reached the review state, and a clock set to when it is due. */
  function learned() {
    const clock = createFixedClock();
    let card = production();
    while (card.state !== "review") {
      card = review(card, "good", clock, answer).card;
      clock.advance(Math.max(0, Date.parse(card.due) - clock.now().getTime()));
    }
    return { card, clock };
  }

  it("returns the next state and the review row", () => {
    const clock = createFixedClock();
    const result = review(production(), "good", clock, answer);
    expect(result.card).toMatchObject({
      itemId: "v-Antrag",
      direction: "production",
      lemma: "Antrag",
      state: "learning",
      reps: 1,
      lastReview: "2026-01-15T09:00:00.000Z",
      suspended: false,
    });
    expect(result.card.due > "2026-01-15T09:00:00.000Z").toBe(true);
    expect(result.review).toEqual({
      itemId: "v-Antrag",
      direction: "production",
      rating: "good",
      at: "2026-01-15T09:00:00.000Z",
      day: "2026-01-15",
      answeredBy: "typed",
      previousState: "new",
    });
    expect(result.error).toBeUndefined();
  });

  it("takes the day of the review from the learner's local time", () => {
    const clock = createFixedClock("2026-01-15T23:30:00.000Z");
    expect(review(production(), "good", clock, answer).review.day).toBe("2026-01-16");
  });

  it("schedules a better rating later than a worse one", () => {
    const { card, clock } = learned();
    const due = (rating: Rating) => review(card, rating, clock, answer).card.due;
    expect(due("again") < due("hard")).toBe(true);
    expect(due("hard") < due("good")).toBe(true);
    expect(due("good") < due("easy")).toBe(true);
  });

  it("logs exactly one error when a review card is forgotten", () => {
    const { card, clock } = learned();
    const lapse = review(card, "again", clock, answer);
    expect(lapse.card).toMatchObject({ state: "relearning", lapses: 1 });
    expect(lapse.error).toEqual({
      at: clock.now().toISOString(),
      source: "srs",
      sublevelId: "A2.2",
      tags: [],
      itemId: "v-Antrag",
      wrong: "die Antrag",
      right: "der Antrag, die Anträge",
    });
    // Failing again while relearning is the same lapse.
    expect(review(lapse.card, "again", clock, answer).error).toBeUndefined();
  });

  it("leaves the wrong answer empty when the learner only rated themselves", () => {
    const { card, clock } = learned();
    expect(review(card, "again", clock, { item, answeredBy: "self" }).error?.wrong).toBe("");
  });

  it("logs no error for a hard answer, or for failing a card not yet learned", () => {
    const { card, clock } = learned();
    expect(review(card, "hard", clock, answer).error).toBeUndefined();
    const first = review(production(), "again", clock, answer);
    expect(first.error).toBeUndefined();
    expect(review(first.card, "again", clock, answer).error).toBeUndefined();
  });

  describe("time", () => {
    afterEach(() => vi.useRealTimers());

    it("gives the same result whatever the machine's clock says", () => {
      const run = (machine: string) => {
        vi.useFakeTimers({ now: new Date(machine) });
        const { card, clock } = learned();
        return [production(), card, review(card, "again", clock, answer)];
      };
      expect(run("2001-01-01T00:00:00Z")).toEqual(run("2090-06-01T00:00:00Z"));
    });
  });

  it("aims for 90% retention", () => {
    const { card, clock } = learned();
    const next = review(card, "good", clock, answer).card;
    // In FSRS, stability is the number of days after which recall has fallen to 90%.
    expect(next.scheduledDays).toBe(Math.round(next.stability));
  });

  it("does not fuzz intervals", () => {
    const { card, clock } = learned();
    // Fuzz is seeded from the card and the time, so vary the time to find any spread.
    const long = { ...card, stability: 100, scheduledDays: 100 };
    const intervals = new Set(
      Array.from({ length: 20 }, () => {
        clock.advance(1000);
        return review(long, "good", clock, answer).card.scheduledDays;
      }),
    );
    expect(intervals.size).toBe(1);
  });
});

const noPairs: IsPair = () => false;

/** For answers that must not count as another word. */
function rated(...args: Parameters<typeof gradeTyped>) {
  const grade = gradeTyped(...args);
  if ("otherWord" in grade) throw new Error(`took ${grade.otherWord.lemma} as another word`);
  return grade;
}

describe("gradeTyped", () => {
  const study = noun("Studie", "die", "Studien");
  const application = noun("Antrag", "der", "Anträge");
  const fruit = noun("Obst", "das", null);
  const parents = noun("Eltern", "die", "Eltern", true);
  const verb: VocabularyItem = {
    ...base,
    id: "v-erinnern",
    lemma: "erinnern",
    frequencyRank: 1,
    pos: "verb",
    verb: { present3sg: "erinnert", partizip2: "erinnert", auxiliary: "haben", separable: false, reflexive: true },
  };
  const phrase: VocabularyItem = { ...base, id: "v-gm", lemma: "Guten Morgen", frequencyRank: 1, pos: "phrase" };

  const others = new Set<string>();

  it.each([
    [study, "die Studie, die Studien"],
    [study, "die Studie, Studien"],
    [study, "  Die Studie  die Studien. "],
    [study, "die Studie / die Studien"],
    [study, "die Studie; die Studien"],
    // The umlaut typed as a letter plus a combining mark.
    [application, "der Antrag, die Antra\u0308ge"],
    [fruit, "das Obst"],
    [parents, "die Eltern"],
    [parents, "die Eltern, die Eltern"],
    [verb, "erinnern"],
    [verb, "sich erinnern"],
    [phrase, "Guten  Morgen"],
  ])("rates %o typed as %s good", (item, typed) => {
    expect(gradeTyped(item, typed, others, [item], noPairs)).toEqual({ rating: "good", reasons: [] });
  });

  it.each([
    [study, "der Studie, die Studien", ["article"]],
    [study, "Studie, Studien", ["article"]],
    [study, "die Studie", ["plural"]],
    [study, "die Studie, die Studie", ["plural"]],
    [fruit, "das Obst, die Obste", ["plural"]],
    [application, "der Antrag, die Antrage", ["plural"]],
    [application, "der Antrak, die Anträge", ["typo"]],
    [application, "der Antra, die Anträge", ["typo"]],
    [application, "der Anttrag, die Anträge", ["typo"]],
    [application, "der antrag, die Anträge", ["typo"]],
    [application, "das Antrak", ["article", "typo", "plural"]],
    [verb, "errinnern", ["typo"]],
    [phrase, "Guten morgen", ["typo"]],
  ])("rates %o typed as %s hard, with the reason", (item, typed, reasons) => {
    expect(gradeTyped(item, typed, others, [item], noPairs)).toEqual({ rating: "hard", reasons });
  });

  it.each([
    [study, ""],
    [study, "die"],
    [study, "die Arbeit, die Arbeiten"],
    [application, "der Antrxk, die Anträge"],
    [application, "der Antragxx, die Anträge"],
    [phrase, "guten morgen"],
    [phrase, "Guten"],
    // "sich" is only optional for a reflexive verb.
    [{ ...verb, verb: { ...verb.verb, reflexive: false } }, "sich erinnern"],
  ])("rates %o typed as %s again", (item, typed) => {
    expect(gradeTyped(item, typed, others, [item], noPairs)).toEqual({ rating: "again", reasons: [] });
  });

  it("gives the form to show after an answer", () => {
    expect([study, fruit, parents, verb].map(germanForm)).toEqual([
      "die Studie, die Studien",
      "das Obst",
      "die Eltern",
      "sich erinnern",
    ]);
  });

  it("shows sich once, and only for a reflexive verb", () => {
    const written = { ...verb, lemma: "sich erinnern" };
    expect(germanForm(written)).toBe("sich erinnern");
    expect(germanForm({ ...verb, verb: { ...verb.verb, reflexive: false } })).toBe("erinnern");
    for (const typed of ["sich erinnern", "erinnern"]) {
      expect(gradeTyped(written, typed, others, [written], noPairs)).toEqual({ rating: "good", reasons: [] });
    }
  });

  describe("a slip that spells another word", () => {
    const one = adjective("ein", 1);
    const give = adjective("geben", 1);
    const week = noun("Woche", "die", "Wochen");
    const year = noun("Jahr", "das", "Jahre");
    const food = noun("Essen", "das", null);
    const lemmas = new Set(["ein", "Kein", "gehen", "geben", "essen", "Essen"]);

    it.each([
      [one, "kein"],
      [one, "Kein"],
      [give, "gehen"],
      [give, "Gehen"],
      [week, "die Wochen, die Wochen"],
      [week, "die wochen, die Wochen"],
      [year, "das Jahre, die Jahre"],
    ])("rates %o typed as %s again", (item, typed) => {
      expect(gradeTyped(item, typed, lemmas, [item], noPairs)).toEqual({ rating: "again", reasons: [] });
    });

    it.each([
      [one, "eim"],
      [give, "gebem"],
      // Only the capital is wrong, although the small word is a lemma too.
      [food, "das essen"],
    ])("rates %o typed as %s hard", (item, typed) => {
      expect(gradeTyped(item, typed, lemmas, [item], noPairs)).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    // Both spellings of an adverb that has two: a final -e, or dar- shortened to dr-.
    const variants = [
      ["gerne", "gern"],
      ["vorne", "vorn"],
      ["darin", "drin"],
      ["daran", "dran"],
      ["darauf", "drauf"],
      // Only "st" + e makes an adjective: another t before the -e does not.
      ["heute", "heut"],
    ].flatMap(([long, short]) => [[long!, short!], [short!, long!]]);
    const adverb = (lemma: string): VocabularyItem => ({ ...base, id: `v-${lemma}`, lemma, frequencyRank: 1, pos: "adverb" });

    it.each(variants)("rates the adverb %s typed as %s hard, although both are lemmas", (lemma, typed) => {
      expect(gradeTyped(adverb(lemma), typed, new Set([lemma, typed]), [], noPairs)).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    it.each(variants)("rates %s typed as %s again when it is not an adverb", (lemma, typed) => {
      expect(gradeTyped(adjective(lemma, 1), typed, new Set([lemma, typed]), [], noPairs)).toEqual({ rating: "again", reasons: [] });
    });

    it.each([
      // A final -s often changes the meaning, so it is not a spelling variant.
      ["nicht", "nichts"],
      ["etwa", "etwas"],
      ["morgen", "morgens"],
      ["morgens", "morgen"],
      // The price of that: this one is a real variant.
      ["nochmals", "nochmal"],
      // Another letter at the end, and an ending that is not the only difference.
      ["dann", "denn"],
      ["gerne", "gerns"],
      // "dr" for "dar" counts only at the start of the word.
      ["sodar", "sodr"],
    ])("rates the adverb %s typed as %s again", (lemma, typed) => {
      expect(rated(adverb(lemma), typed, new Set([lemma, typed]), [], noPairs).rating).toBe("again");
    });

    it("collects the lemmas of the sublevel and the ones already known", () => {
      expect(otherLemmas(sublevel([one, give]), new Set(["vor"]))).toEqual(new Set(["ein", "geben", "vor"]));
    });
  });
});

describe("an adjective card", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });
  const course = Object.values(files).flatMap((file) => file.vocabulary);
  const lemmas = new Set(course.map((item) => item.lemma));
  // Made up: no word ending in -a is taught yet.
  const rosa = adjective("rosa", 1);
  const real = (lemma: string): VocabularyItem => {
    const item = lemma === "rosa" ? rosa : course.find((i) => i.lemma === lemma && i.pos === "adjective");
    if (!item) throw new Error(`no adjective ${lemma} in curriculum/`);
    return item;
  };
  const grade = (lemma: string, typed: string, isPair = noPairs) =>
    gradeTyped(real(lemma), typed, lemmas, course, isPair);

  const good = { rating: "good", reasons: [] };
  const article = { rating: "hard", reasons: ["article"] };
  const typo = { rating: "hard", reasons: ["typo"] };
  const again = { rating: "again", reasons: [] };

  it.each([
    ["erste", "erste", good],
    ["erste", "der erste", good],
    ["erste", " Die  erste. ", good],
    ["erste", "das erste", good],
    ["erste", "die ersten", good],
    ["erste", "ein erster", good],
    ["erste", "ein erstes", good],
    ["erste", "eine erste", good],
    ["erste", "der erster", article],
    ["erste", "der ersten", article],
    ["erste", "ein erste", article],
    ["erste", "das erstes", article],
    ["erste", "eine ersten", article],
    ["erste", "der ersze", typo],
    ["erste", "ein erstez", typo],
    // Another case stays out, and the stem alone is the adverb.
    ["erste", "am ersten", again],
    ["erste", "erst", again],
    ["erste", "der erst", again],
    ["gut", "gut", good],
    ["gut", "der gute", good],
    ["gut", "ein guter", good],
    ["gut", "ein gutes", good],
    ["gut", "der gut", article],
    ["gut", "der guter", article],
    ["gut", "der gutr", typo],
    // The comparative is another word.
    ["gut", "besser", again],
    ["dunkel", "der dunkle", good],
    ["dunkel", "ein dunkles", good],
    ["dunkel", "der dunkele", typo],
    ["teuer", "die teure", good],
    ["teuer", "ein teurer", good],
    // Only au and eu lose the e before -r.
    ["sicher", "der sichere", good],
    ["hoch", "der hohe", good],
    ["hoch", "ein hoher", good],
    ["hoch", "der hoch", article],
    ["hoch", "der hoche", typo],
    ["parallel", "die parallele", good],
    ["fit", "ein fitter", good],
    ["rosa", "rosa", good],
    ["rosa", "das rosa", good],
    ["rosa", "ein rosa", good],
    ["rosa", "rosae", typo],
    ["super", "ein super", good],
    // No endings, although the lemma tables list such forms.
    ["keinerlei", "keinerleie", typo],
    ["keinerlei", "der keinerleie", typo],
    ["egal", "egale", typo],
    ["egal", "der egale", typo],
    // A form that is another taught word is that word without an article, not with one.
    ["lang", "die lange", good],
    ["lang", "lange", again],
    ["spät", "ein später", good],
    ["spät", "später", again],
  ])("rates the card %s typed as %s", (lemma, typed, expected) => {
    expect(grade(lemma, typed)).toEqual(expected);
  });

  it.each([
    ["erste", "erster"],
    ["erste", "ersten"],
    ["erste", "erstes"],
    ["erste", "erstem"],
    ["gut", "gute"],
    ["gut", "gutes"],
    ["dunkel", "dunkle"],
    ["teuer", "teurer"],
    ["hoch", "hohe"],
    // "Alter" is a taught noun, but its capital tells them apart.
    ["alt", "alter"],
  ])("takes the card %s typed as %s as right and asks for the card's word", (lemma, typed) => {
    expect(grade(lemma, typed)).toEqual({ otherWord: real(lemma) });
  });

  it("does the same before the learner has met that word", () => {
    expect(gradeTyped(real("spät"), "später", new Set(), course, noPairs)).toEqual(again);
  });

  const listed: IsPair = (a, b) => [a.lemma, b.lemma].sort().join() === "dritte,zweite";

  it.each(["der zweite", "ein zweiter", "zweite", "zweiter"])("takes %s as another right word", (typed) => {
    expect(grade("dritte", typed, listed)).toEqual({ otherWord: real("zweite") });
  });

  it.each(["der zweiter", "der zweit"])("does not take %s as another right word", (typed) => {
    expect(grade("dritte", typed, listed)).toEqual(again);
  });

  const cards = course.filter((item) => item.pos === "adjective");

  // A new word here is a decision: it is right as it stands and in no other form.
  it("has these cards in curriculum/ whose word takes no ending", () => {
    const without = cards.filter((item) => adjectiveForms(item).length === 0).map((item) => item.lemma);
    expect(without.sort()).toEqual(["allerlei", "egal", "keinerlei", "okay", "orange", "rosa", "super"]);
  });

  // Without an article these count as the other word, not as a form of the card.
  it("has these forms in curriculum/ that are also another taught word", () => {
    const taught = cards.flatMap((item) =>
      adjectiveForms(item)
        .filter((form) => form !== item.lemma && lemmas.has(form))
        .map((form) => [item, form] as const),
    );
    expect([...new Set(taught.map(([item, form]) => `${item.lemma}: ${form}`))].sort()).toEqual([
      "billig: billigen",
      "einig: einige",
      "einig: einigen",
      "fern: ferner",
      "früh: früher",
      "heiß: heißen",
      "kühl: kühlen",
      "lang: lange",
      "laut: lauten",
      "leer: leeren",
      "lieb: lieben",
      "reich: reichen",
      "schlicht: schlichten",
      "spät: später",
      "tätig: tätigen",
      "wahr: wahren",
      "weich: weichen",
      "weit: weiter",
    ]);
    for (const [item, form] of taught) {
      expect(gradeTyped(item, form, lemmas, course, noPairs)).not.toHaveProperty("otherWord");
    }
  });
});

// What the adverb spelling patterns let through, as "lemma of the item <- lemma typed".
const SAME_WORD = [
  "daran <- dran", "dran <- daran", "darauf <- drauf", "drauf <- darauf", "darin <- drin", "drin <- darin", "gern <- gerne", "gerne <- gern",
  "vorn <- vorne", "vorne <- vorn",
];
// This fits the -e pattern although "lang" is mostly the adjective; close enough in meaning to keep.
const ADVERB_PAIRS = [...SAME_WORD, "lange <- lang"].sort();

describe("another right word", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });
  const vocabulary = Object.values(files).flatMap((file) => file.vocabulary);
  const real = (lemma: string): VocabularyItem => {
    const item = vocabulary.find((i) => i.lemma === lemma);
    if (!item) throw new Error(`no ${lemma} in curriculum/`);
    return item;
  };
  // Made up, because no pair in curriculum/ is plural-only.
  const expenses = (lemma: string): VocabularyItem => ({
    ...noun(lemma, "die", lemma, true),
    translations: { en: ["expenses"], es: ["gastos"] },
  });

  const immer = real("immer");
  const stets = real("stets");
  const rabatt = real("Rabatt");
  const nachlass = real("Preisnachlass");
  const fruehjahr = real("Frühjahr");
  const fruehling = real("Frühling");
  const applaus = real("Applaus");
  const beifall = real("Beifall");
  const website = real("Website");
  const webseite = real("Webseite");
  const betragen = real("betragen");
  const belaufen = real("belaufen");
  const spesen = expenses("Spesen");
  const unkosten = expenses("Unkosten");
  const course = [...vocabulary, spesen, unkosten];
  // Stands in for the checked list, which the app passes in (src/content/word-pairs.test.ts).
  const listed = [
    [immer, stets],
    [rabatt, nachlass],
    [fruehjahr, fruehling],
    [applaus, beifall],
    [website, webseite],
    [betragen, belaufen],
    [spesen, unkosten],
  ];
  const isPair: IsPair = (a, b) => listed.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
  const grade = (item: VocabularyItem, typed: string) => gradeTyped(item, typed, new Set(), course, isPair);

  // "erste" is "erst" plus -e, like gern and gerne, but it is the adjective "first" (#158).
  it.each([
    ["erst", "erste"],
    ["erste", "erst"],
  ])("rates the card %s typed as %s again", (lemma, typed) => {
    expect(rated(real(lemma), typed, new Set([lemma, typed]), course, isPair)).toEqual({ rating: "again", reasons: [] });
  });

  it.each([
    [immer, "stets", stets],
    [immer, " Stets. ", stets],
    [rabatt, "der Preisnachlass, die Preisnachlässe", nachlass],
    [rabatt, "der Preisnachlass, Preisnachlässe", nachlass],
    [rabatt, "der Preisnachlass", nachlass],
    // Nothing is saved for this answer, so a missing article costs nothing to let through.
    [rabatt, "Preisnachlass", nachlass],
    [rabatt, "der preisnachlass", nachlass],
    [fruehjahr, "der Frühling", fruehling],
    [applaus, "der Beifall", beifall],
    [spesen, "die Unkosten", unkosten],
    [spesen, "die Unkosten, die Unkosten", unkosten],
    [betragen, "sich belaufen", belaufen],
    [betragen, "belaufen", belaufen],
    [belaufen, "betragen", betragen],
    // One letter from the card's word, and a word of its own.
    [website, "die Webseite", webseite],
    [website, "Webseite", webseite],
    [website, "die Webseite, die Webseiten", webseite],
    [webseite, "die Website", website],
  ])("on the card %o, names %s as another word and gives no rating", (item, typed, otherWord) => {
    expect(grade(item, typed)).toEqual({ otherWord });
  });

  it.each([
    [immer, "nie"],
    [immer, "stetz"],
    [rabatt, "die Preisnachlass"],
    [fruehjahr, "das Frühling"],
    [rabatt, "das Haus, die Häuser"],
    [rabatt, "der Preisnachlass, die Preisnachlasse"],
    [rabatt, "die Preisnachlässe"],
    [applaus, "der Beifall, die Beifälle"],
    [spesen, "die Unkosten, die Unkostens"],
    [belaufen, "sich betragen"],
    // Right German, but not in the list given here: the engine judges no pair itself.
    [real("Unternehmen"), "die Firma"],
    [real("Anwalt"), "der Rechtsanwalt"],
  ])("on the card %o, counts %s as wrong", (item, typed) => {
    expect(grade(item, typed)).toEqual({ rating: "again", reasons: [] });
  });

  it("still grades a slip as a slip when the other word it is close to has the wrong article", () => {
    expect(grade(website, "das Webseite")).toEqual({ rating: "hard", reasons: ["article", "typo", "plural"] });
  });

  it.each([
    ["gern", "gerne"],
    ["vorn", "vorne"],
    ["drin", "darin"],
  ])("takes the other spelling of %s, %s, for a right word only when the list names it", (one, two) => {
    for (const [card, typed] of [[one, two], [two, one]] as const) {
      const others = new Set([one, two]);
      expect(gradeTyped(real(card), typed, others, vocabulary, () => true)).toEqual({ otherWord: real(typed) });
      expect(gradeTyped(real(card), typed, others, vocabulary, noPairs)).toEqual({ rating: "hard", reasons: ["typo"] });
    }
  });

  it("does not take a slip in the card's own word for another word", () => {
    const phrase: VocabularyItem = { ...base, id: "v-gm", lemma: "Guten Morgen", frequencyRank: 1, pos: "phrase" };
    // Two capitals wrong is past a typo, and the card itself is not "another" word.
    expect(gradeTyped(phrase, "guten morgen", new Set(), [phrase], () => true)).toEqual({ rating: "again", reasons: [] });
  });

  it("leaves the rating to the next answer", () => {
    const clock = createFixedClock();
    const card = newCardsForToday(sublevel([immer]), [], new Set(), clock, [])[0]!;
    const first = grade(immer, "stets");
    expect(first).not.toHaveProperty("rating");
    const second = grade(immer, "immer");
    if ("otherWord" in second) throw new Error("the card's word is not another word");
    const answer = { item: immer, answeredBy: "typed" as const, typed: "immer" };
    expect(review(card, second.rating, clock, answer).review).toMatchObject({ rating: "good", previousState: "new" });
  });

  it("cannot be saved as a rating without looking at it first", () => {
    // Checked by the typecheck: a rating on every grade would let a caller save it unasked.
    expectTypeOf<TypedGrade>().not.toHaveProperty("rating");
  });
});

describe("a noun declined like an adjective", () => {
  const declined = (lemma: string, plural: string): VocabularyItem => ({
    ...base,
    id: `v-${lemma}`,
    lemma,
    frequencyRank: 1,
    pos: "noun",
    article: "der",
    plural,
    adjectival: true,
  });
  // The two ways curriculum/ writes such a card: the lemma with -r, or without.
  const refugee = declined("Geflüchteter", "Geflüchtete");
  const chair = declined("Vorsitzende", "Vorsitzenden");
  const flight = noun("Flüchtling", "der", "Flüchtlinge");
  const course = [refugee, chair, flight];
  const others = new Set(["Geflüchteter", "Vorsitzende", "Flüchtling"]);
  const grade = (item: VocabularyItem, typed: string) => gradeTyped(item, typed, others, course, () => true);

  it.each([
    "der Geflüchtete, die Geflüchteten",
    "die Geflüchtete, die Geflüchteten",
    "Der Geflüchtete, Die Geflüchteten",
    "ein Geflüchteter, die Geflüchteten",
    "eine Geflüchtete, die Geflüchteten",
    "der Geflüchtete, Geflüchtete",
    "der Geflüchtete, Geflüchteten",
  ])("rates %s good", (typed) => {
    expect(grade(refugee, typed)).toEqual({ rating: "good", reasons: [] });
  });

  it.each([
    ["der Geflüchteter, die Geflüchteten", ["article"]],
    ["die Geflüchteter, die Geflüchteten", ["article"]],
    ["ein Geflüchtete, die Geflüchteten", ["article"]],
    ["eine Geflüchteter, die Geflüchteten", ["article"]],
    ["das Geflüchtete, die Geflüchteten", ["article"]],
    // Without an article, as for any noun.
    ["Geflüchteter, die Geflüchteten", ["article"]],
    ["Geflüchtete, die Geflüchteten", ["article"]],
    // Without the plural, as for any noun.
    ["der Geflüchtete", ["plural"]],
    ["ein Geflüchteter", ["plural"]],
    ["der Geflüchtete die", ["plural"]],
    ["Geflüchteter", ["article", "plural"]],
    ["der Geflüchtete, die Geflüchtete", ["plural"]],
    ["der Geflüchtete, die Geflüchteter", ["plural"]],
    ["der Geflüchtet, die Geflüchteten", ["typo"]],
    ["der geflüchtete, die Geflüchteten", ["typo"]],
    ["Geflüchtet, die Geflüchteten", ["article", "typo"]],
    ["Geflüchtetet, die Geflüchteten", ["article", "typo"]],
    ["das Geflüchtet, die Geflüchteten", ["article", "typo"]],
  ])("rates %s hard", (typed, reasons) => {
    expect(grade(refugee, typed)).toEqual({ rating: "hard", reasons });
  });

  // The last one is two letters from the form that goes with "ein".
  it.each(["die Geflüchteten", "der Student", "", "ein Geflüchtet, die Geflüchteten"])("rates %o wrong", (typed) => {
    expect(grade(refugee, typed)).toEqual({ rating: "again", reasons: [] });
  });

  it("reads a card written without the -r the same way", () => {
    for (const typed of ["der Vorsitzende", "die Vorsitzende", "ein Vorsitzender", "eine Vorsitzende"]) {
      expect(grade(chair, `${typed}, die Vorsitzenden`)).toEqual({ rating: "good", reasons: [] });
    }
    expect(grade(chair, "der Vorsitzender, die Vorsitzenden")).toEqual({ rating: "hard", reasons: ["article"] });
  });

  it("never shows the wrong form as the answer", () => {
    expect([refugee, chair].map(germanForm)).toEqual([
      "der Geflüchtete, die Geflüchteten",
      "der Vorsitzende, die Vorsitzenden",
    ]);
  });

  it.each([
    "der Geflüchtete",
    "die Geflüchtete",
    "ein Geflüchteter",
    "Geflüchteter",
    "Geflüchtete",
    "der geflüchtete",
    "der Geflüchtete, die Geflüchteten",
  ])("takes %s for another right word on a paired card", (typed) => {
    expect(grade(flight, typed)).toEqual({ otherWord: refugee });
  });

  it.each([
    "der Geflüchteter",
    "ein Geflüchtete",
    "das Geflüchtete",
    "die Geflüchteten",
    "der Geflüchtete, die Geflüchtete",
    "der Geflüchtete die",
    "der Geflüchtet",
  ])("does not take %s for another right word", (typed) => {
    expect(grade(flight, typed)).toEqual({ rating: "again", reasons: [] });
  });
});

describe("every word in curriculum/", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });

  it.each(Object.entries(files))(
    "%s: its own form is good, and no other lemma passes as a typo",
    (_, file) => {
      const lemmas = otherLemmas(file, new Set());
      const wrong: string[] = [];
      for (const item of file.vocabulary) {
        const own = germanForm(item);
        if (rated(item, own, lemmas, file.vocabulary, noPairs).rating !== "good") wrong.push(`${item.id} rejects ${own}`);
        for (const other of lemmas) {
          // A lemma that differs only in capitals (Essen, essen) is a slip of the same word.
          if (other.toLowerCase() === item.lemma.toLowerCase()) continue;
      // Two letters apart in length is never a slip; skipping those keeps the test quick.
      if (Math.abs(other.length - item.lemma.length) > 1) continue;
          const shown = item.pos === "noun" && item.adjectival ? item.lemma.replace(/r$/, "") : item.lemma;
          const typed = own.replace(shown, () => other);
          if (item.pos === "adverb" && ADVERB_PAIRS.includes(`${item.lemma} <- ${other}`)) continue;
          if (rated(item, typed, lemmas, [], noPairs).reasons.includes("typo")) wrong.push(`${item.id} takes ${typed}`);
        }
      }
      expect(Object.keys(files)).toHaveLength(11);
      expect(wrong).toEqual([]);
    },
    30_000,
  );
});

describe("a card whose word was shown", () => {
  const item = { id: "v-Antrag", lemma: "Antrag", pos: "adverb", sublevel: "A2.2" } as VocabularyItem;
  const shown = { item, answeredBy: "typed" as const, typed: "x", shown: true };
  const plain = { ...shown, shown: false };

  /** A card after `goods` answers rated Good, each when it was due, and the clock at its next. */
  function after(goods: number, start = createFixedClock()) {
    let card = cardsFor(item, start)[0]!;
    const wait = () => start.advance(Math.max(0, Date.parse(card.due) - start.now().getTime()));
    for (let i = 0; i < goods; i++) {
      wait();
      card = review(card, "good", start, plain).card;
    }
    wait();
    return { card, clock: start };
  }

  it("has one day as its limit", () => {
    expect(SHOWN_WORD_DUE_DAYS).toBe(1);
  });

  it.each([
    ["a new card", 0, "new"],
    ["a card in learning", 1, "learning"],
  ] as const)("keeps the earlier time for %s", (_name, goods, state) => {
    const { card, clock } = after(goods);
    expect(card.state).toBe(state);
    const result = review(card, "hard", clock, shown);
    expect(result).toEqual({ ...review(card, "hard", clock, plain), card: result.card });
    expect(result.card).toEqual(review(card, "hard", clock, plain).card);
    expect(Date.parse(result.card.due) - clock.now().getTime()).toBeLessThan(60 * 60_000);
  });

  it("brings a card rated Good five times to the start of tomorrow", () => {
    const { card, clock } = after(5);
    const today = clock.localDay().key;
    const unshown = review(card, "hard", clock, plain);
    expect(unshown.card.scheduledDays).toBeGreaterThan(300);

    const result = review(card, "hard", clock, shown);
    // Midnight in the learner's time, which is UTC+1 here.
    const tomorrow = new Date(`${today}T23:00:00.000Z`).toISOString();
    expect(result.card).toEqual({ ...unshown.card, due: tomorrow, scheduledDays: 1 });
    expect(clock.localDay(new Date(result.card.due)).key > today).toBe(true);
    // The log says what the card says: rated Hard, at this time.
    expect(result.review).toEqual(unshown.review);
    expect(result.review).toMatchObject({ rating: "hard", at: result.card.lastReview });
    expect(result.error).toBeUndefined();
  });

  it("also limits a card shown just before midnight, and on the night the clocks change", () => {
    const { card } = after(5);
    const late = createFixedClock("2027-06-01T22:59:00.000Z");
    expect(review(card, "hard", late, shown).card.due).toBe("2027-06-01T23:00:00.000Z");
    // Germany goes to summer time at 01:00 UTC on 28 March 2027: that day is 23 hours long.
    const spring = {
      now: () => new Date("2027-03-28T10:00:00.000Z"),
      localDay: (at = new Date("2027-03-28T10:00:00.000Z")) => {
        const offset = at.getTime() < Date.parse("2027-03-28T01:00:00.000Z") ? 60 : 120;
        return { key: new Date(at.getTime() + offset * 60_000).toISOString().slice(0, 10), utcOffsetMinutes: offset };
      },
    };
    expect(review(card, "hard", spring, shown).card.due).toBe("2027-03-28T22:00:00.000Z");
  });
});

describe("ratingWhenShown", () => {
  const item = { id: "v-x" } as VocabularyItem;

  it("rates a word shown after another right word Hard", () => {
    expect(ratingWhenShown({ otherWord: item })).toBe("hard");
  });

  it("has no rating for a word asked for after anything else", () => {
    for (const rating of ["again", "hard", "good"] as const) {
      expect(ratingWhenShown({ rating, reasons: [] })).toBeUndefined();
    }
  });
});

describe("knownLemmas", () => {
  it("counts a lemma once its production card has reached review, also after a lapse", () => {
    const [card] = newCardsForToday(course, [], new Set(), createFixedClock(), []);
    const cards: Card[] = [
      { ...card!, lemma: "new" },
      { ...card!, lemma: "learning", state: "learning" },
      { ...card!, lemma: "forgotten", state: "relearning", lapses: 1 },
      { ...card!, lemma: "recognised", state: "review", direction: "recognition" },
      { ...card!, lemma: "known", state: "review" },
      { ...card!, lemma: "dropped from content", state: "review", suspended: true },
    ];
    expect(knownLemmas(cards)).toEqual(new Set(["forgotten", "known", "dropped from content"]));
  });
});

it("lets these adverbs in curriculum/ pass for another lemma", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });
  const vocabulary = Object.values(files).flatMap((file) => file.vocabulary);
  // Every lemma of every sublevel: the learner may know any of them by now.
  const lemmas = new Set(vocabulary.map((item) => item.lemma));
  const passed = new Set<string>();
  for (const item of vocabulary.filter((i) => i.pos === "adverb")) {
    for (const other of lemmas) {
      if (other.toLowerCase() === item.lemma.toLowerCase()) continue;
      // Two letters apart in length is never a slip; skipping those keeps the test quick.
      if (Math.abs(other.length - item.lemma.length) > 1) continue;
      if (rated(item, other, lemmas, [], noPairs).reasons.includes("typo")) passed.add(`${item.lemma} <- ${other}`);
    }
  }
  expect([...passed].sort()).toEqual(ADVERB_PAIRS);
}, 30_000);

describe("clockLooksSetBack", () => {
  const clock = createFixedClock("2026-02-10T09:00:00.000Z");
  const card = (lastReview: string | null, suspended = false) => ({ lastReview, suspended });

  it.each([
    ["no card", [], false],
    ["cards never answered or answered before", [card(null), card("2026-02-09T09:00:00.000Z")], false],
    ["a card answered exactly 24 hours after now", [card("2026-02-11T09:00:00.000Z")], false],
    ["a card answered more than 24 hours after now", [card(null), card("2026-02-11T09:00:00.001Z")], true],
    ["such a card that is suspended", [card("2027-02-11T09:00:00.000Z", true)], false],
  ])("with %s", (_name, cards, expected) => {
    expect(clockLooksSetBack(cards, clock)).toBe(expected);
  });
});

describe("a card whose last review lies after now, because the clock was wrong", () => {
  const item = course.vocabulary[0]!;
  const wrong = createFixedClock("2026-02-20T09:00:00.000Z");
  const right = createFixedClock("2026-02-10T09:00:00.000Z");
  const answered = () => review(cardsFor(item, wrong)[0]!, "easy", wrong, { item, answeredBy: "self" }).card;

  it.each(["again", "hard", "good", "easy"] as const)("takes the answer %s and schedules it from now", (rating) => {
    const card = answered();
    const result = review(card, rating, right, { item, answeredBy: "self" });
    // As if the last review had been just now: no negative interval.
    const fromNow = review({ ...card, lastReview: right.now().toISOString() }, rating, right, { item, answeredBy: "self" });
    expect(result.card).toEqual(fromNow.card);
    expect(result.card.lastReview).toBe(right.now().toISOString());
    expect(result.card.due > right.now().toISOString()).toBe(true);
    expect(result.card.reps).toBe(card.reps + 1);
    expect(result.review.at).toBe(right.now().toISOString());
  });
});

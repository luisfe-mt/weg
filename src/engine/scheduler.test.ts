import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { Card } from "../ports/card-store";
import type { Rating, Review } from "../ports/review-log";
import { createFixedClock } from "../test/fakes/clock";
import {
  cardsFor,
  germanForm,
  gradeTyped,
  knownLemmas,
  isPair,
  newCardsForToday,
  otherLemmas,
  review,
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
    expect(gradeTyped(item, typed, others, [item])).toEqual({ rating: "good", reasons: [] });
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
    expect(gradeTyped(item, typed, others, [item])).toEqual({ rating: "hard", reasons });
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
    expect(gradeTyped(item, typed, others, [item])).toEqual({ rating: "again", reasons: [] });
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
      expect(gradeTyped(written, typed, others, [written])).toEqual({ rating: "good", reasons: [] });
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
      expect(gradeTyped(item, typed, lemmas, [item])).toEqual({ rating: "again", reasons: [] });
    });

    it.each([
      [one, "eim"],
      [give, "gebem"],
      // Only the capital is wrong, although the small word is a lemma too.
      [food, "das essen"],
    ])("rates %o typed as %s hard", (item, typed) => {
      expect(gradeTyped(item, typed, lemmas, [item])).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    // Both spellings of an adverb that has two: a final -e, or dar- shortened to dr-.
    const variants = [
      ["gerne", "gern"],
      ["vorne", "vorn"],
      ["darin", "drin"],
      ["daran", "dran"],
    ].flatMap(([long, short]) => [[long!, short!], [short!, long!]]);
    const adverb = (lemma: string): VocabularyItem => ({ ...base, id: `v-${lemma}`, lemma, frequencyRank: 1, pos: "adverb" });

    it.each(variants)("rates the adverb %s typed as %s hard, although both are lemmas", (lemma, typed) => {
      expect(gradeTyped(adverb(lemma), typed, new Set([lemma, typed]), [])).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    it.each(variants)("rates %s typed as %s again when it is not an adverb", (lemma, typed) => {
      expect(gradeTyped(adjective(lemma, 1), typed, new Set([lemma, typed]), [])).toEqual({ rating: "again", reasons: [] });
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
      expect(rated(adverb(lemma), typed, new Set([lemma, typed]), []).rating).toBe("again");
    });

    it("collects the lemmas of the sublevel and the ones already known", () => {
      expect(otherLemmas(sublevel([one, give]), new Set(["vor"]))).toEqual(new Set(["ein", "geben", "vor"]));
    });
  });
});

// What the adverb spelling patterns let through, as "lemma of the item <- lemma typed".
const SAME_WORD = [
  "daran <- dran", "dran <- daran", "darin <- drin", "drin <- darin", "gern <- gerne", "gerne <- gern",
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
  const word = (lemma: string, en: string[], es: string[], pos: "adverb" | "adjective" = "adverb"): VocabularyItem => ({
    ...base,
    id: `v-${lemma}`,
    lemma,
    frequencyRank: 1,
    translations: { en, es },
    pos,
  });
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
  const grade = (item: VocabularyItem, typed: string) => gradeTyped(item, typed, new Set(), course);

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
    // A synonym the rule misses, because the translations differ (#112).
    [real("Unternehmen"), "die Firma"],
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
  ])("grades the other spelling of %s, %s, as a slip, not as another word", (one, two) => {
    for (const [card, typed] of [[one, two], [two, one]] as const) {
      expect(gradeTyped(real(card), typed, new Set([one, two]), vocabulary)).toEqual({
        rating: "hard",
        reasons: ["typo"],
      });
    }
  });

  it("does not take a slip in the card's own word for another word", () => {
    const phrase: VocabularyItem = { ...base, id: "v-gm", lemma: "Guten Morgen", frequencyRank: 1, pos: "phrase" };
    // Two capitals wrong is past a typo, and the card itself is not "another" word.
    expect(gradeTyped(phrase, "guten morgen", new Set(), [phrase])).toEqual({ rating: "again", reasons: [] });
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

  it.each([
    ["the same translations", ["bank"], ["banco"], ["bank"], ["banco"], true],
    ["capitals and spaces aside", ["Bank "], ["banco"], ["bank"], ["banco"], true],
    ["a note on one side of one language", ["bank (money)"], ["banco"], ["bank"], ["banco"], true],
    ["different notes", ["bank (money)"], ["banco"], ["bank (river)"], ["banco"], false],
    ["a note on one side of both languages", ["in (a language)"], ["en (un idioma)"], ["in"], ["en"], false],
    ["the same note in both", ["live (somewhere)"], ["vivir (en)"], ["live (somewhere)"], ["vivir"], true],
    ["a note word for word in neither", ["yes (no)"], ["sí (no)"], ["yes"], ["sí"], false],
    ["only English", ["state"], ["estado"], ["state"], ["afirmar"], false],
    ["only Spanish", ["to be"], ["estar"], ["to lie"], ["estar"], false],
    ["more translations of one word", ["to begin"], ["empezar"], ["to begin"], ["empezar", "comenzar"], true],
    ["more translations of each", ["end", "finish"], ["fin"], ["end", "close"], ["fin"], false],
    ["a capital that changes the sense", ["state"], ["Estado"], ["condition", "state"], ["estado"], false],
    ["only a side meaning of one", ["state"], ["estado"], ["constitution", "state"], ["constitución", "estado"], false],
    ["only a side meaning, the other way round", ["constitution", "state"], ["constitución", "estado"], ["state"], ["estado"], false],
    ["main meanings listed by both", ["end", "close"], ["fin"], ["close", "end"], ["fin"], true],
    ["part of a translation", ["to take"], ["tomar"], ["to take part"], ["tomar parte"], false],
  ])("compares %s", (_, en, es, otherEn, otherEs, same) => {
    expect(isPair(word("a", en, es), word("b", otherEn, otherEs))).toBe(same);
  });

  it("needs the same part of speech", () => {
    expect(isPair(immer, word("ständig", ["always"], ["siempre"], "adjective"))).toBe(false);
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
        if (rated(item, own, lemmas, file.vocabulary).rating !== "good") wrong.push(`${item.id} rejects ${own}`);
        for (const other of lemmas) {
          // A lemma that differs only in capitals (Essen, essen) is a slip of the same word.
          if (other.toLowerCase() === item.lemma.toLowerCase()) continue;
      // Two letters apart in length is never a slip; skipping those keeps the test quick.
      if (Math.abs(other.length - item.lemma.length) > 1) continue;
          const typed = own.replace(item.lemma, () => other);
          if (item.pos === "adverb" && ADVERB_PAIRS.includes(`${item.lemma} <- ${other}`)) continue;
          if (rated(item, typed, lemmas, []).reasons.includes("typo")) wrong.push(`${item.id} takes ${typed}`);
        }
      }
      expect(Object.keys(files)).toHaveLength(11);
      expect(wrong).toEqual([]);
    },
    30_000,
  );
});

describe("knownLemmas", () => {
  it("counts a lemma only while its production card is in the review state", () => {
    const [card] = newCardsForToday(course, [], new Set(), createFixedClock(), []);
    const cards: Card[] = [
      { ...card!, lemma: "new" },
      { ...card!, lemma: "learning", state: "learning" },
      { ...card!, lemma: "relearning", state: "relearning" },
      { ...card!, lemma: "recognised", state: "review", direction: "recognition" },
      { ...card!, lemma: "known", state: "review" },
      { ...card!, lemma: "dropped from content", state: "review", suspended: true },
    ];
    expect(knownLemmas(cards)).toEqual(new Set(["known", "dropped from content"]));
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
      if (rated(item, other, lemmas, []).reasons.includes("typo")) passed.add(`${item.lemma} <- ${other}`);
    }
  }
  expect([...passed].sort()).toEqual(ADVERB_PAIRS);
}, 30_000);

// Every pair `isPair` finds in curriculum/ today. A change to the curriculum that adds or removes
// one fails here, so that someone reads it. Being listed first does not make a pair right: these
// are only the ones nobody has doubted yet, and #112 checks them all.
const NOT_YET_DOUBTED = `
Abkommen = Einigung
Abmachung = Absprache
Abmachung = Einigung
Abmachung = Vereinbarung
Absprache = Vereinbarung
Allianz = Bündnis
Angestellter = Arbeitnehmer
Angestellter = Beschäftigter
Anwalt = Rechtsanwalt
Anwender = Benutzer
Anwender = Nutzer
Appell = Aufruf
Applaus = Beifall
Arbeitnehmer = Beschäftigter
Arbeitnehmer = Mitarbeiter
Aufstieg = Beförderung
Auftritt = Performance
Augenblick = Moment
Ausbau = Ausweitung
Ausbau = Erweiterung
Ausbildung = Berufsausbildung
Auskunft = Information
Aussage = Statement
Ausweitung = Erweiterung
Autor = Verfasser
Autorin = Verfasserin
Bedrohung = Drohung
Beginn = Start
Beleg = Beweis
Benutzer = Nutzer
Benutzung = Gebrauch
Benutzung = Nutzung
Beteiligung = Teilnahme
Beweis = Nachweis
Bewerbungsgespräch = Vorstellungsgespräch
Beziehung = Verhältnis
Bezug = Bezugnahme
Bildschirm = Display
Branche = Sektor
Detail = Einzelheit
Dienstleistung = Service
Differenz = Unterschied
Ding = Sache
Distanz = Entfernung
Effekt = Wirkung
Einigung = Vereinbarung
Ergebnis = Resultat
Erkrankung = Krankheit
Erstattung = Rückerstattung
Etage = Stock
Etappe = Phase
Fakt = Tatsache
Flüchtling = Geflüchteter
Forschungsfrage = Fragestellung
Frucht = Obst
Frühjahr = Frühling
Gebrauch = Nutzung
Geschäftsführung = Geschäftsleitung
Gespräch = Unterhaltung
Grundsatz = Prinzip
Herkunft = Ursprung
Internetseite = Webseite
Kooperation = Zusammenarbeit
Krankenwagen = Rettungswagen
Künstler = Künstlerin
Lastkraftwagen = Lastwagen
Lied = Song
Magazin = Zeitschrift
Mannschaft = Team
Mittelpunkt = Zentrum
Organisator = Veranstalter
Preisnachlass = Rabatt
Realität = Wirklichkeit
Redebeitrag = Wortbeitrag
Referent = Referentin
Teilnehmer = Teilnehmerin
Tendenz = Trend
Tool = Werkzeug
Unterbringung = Unterkunft
Verspätung = Verzögerung
Veränderung = Änderung
Volkswirt = Ökonom
Vorfall = Zwischenfall
Webseite = Website
Zuhörer = Zuhörerin
abdecken = bedecken
ablehnen = zurückweisen
abschicken = verschicken
allzu = zu
anbieten = bieten
anfangen = beginnen
ankommen = eintreffen
anstatt = statt
anzweifeln = bezweifeln
aufladen = laden
ausbauen = erweitern
ausgeglichen = ausgewogen
ausprobieren = testen
beeindruckend = eindrucksvoll
beenden = enden
befürchten = fürchten
beinahe = fast
beinahe = nahezu
beinhalten = enthalten
belaufen = betragen
benutzen = verwenden
benötigen = brauchen
bereits = schon
beschließen = entscheiden
beschränken = einschränken
beträchtlich = erheblich
bevor = ehe
bezahlen = zahlen
binnen = innerhalb
buchen = reservieren
darin = drin
dennoch = trotzdem
derzeitig = jetzig
deshalb = deswegen
durchführen = realisieren
effektiv = wirksam
eigenständig = unabhängig
einschließlich = inklusive
empfangen = erhalten
erfassen = registrieren
erneut = nochmal
erneut = wieder
eventuell = womöglich
fair = gerecht
fast = nahezu
fliehen = flüchten
folgend = nachfolgend
fraglich = zweifelhaft
garantieren = gewährleisten
geeignet = passend
gucken = schauen
immer = stets
immerhin = wenigstens
immerhin = zumindest
jetzt = nun
kostenfrei = kostenlos
letztendlich = letztlich
liefern = zustellen
lokal = örtlich
machen = tun
meist = meistens
mindestens = wenigstens
mindestens = zumindest
möglicherweise = womöglich
nie = niemals
notwendig = nötig
oft = oftmals
ohnehin = sowieso
organisieren = veranstalten
prompt = umgehend
putzen = reinigen
reduzieren = verringern
seitdem = seither
sofortig = umgehend
streng = strikt
super = toll
teils = teilweise
trauen = vertrauen
unterschiedlich = verschieden
unterschreiben = unterzeichnen
vernichten = zerstören
verändern = ändern
vorn = vorne
wenigstens = zumindest
wirtschaftlich = ökonomisch
`;
// Pairs a learner should not be told are right.
const DOUBTFUL = [
  "Hauptstadt = Kapital", // wrong: a capital city, and capital as money
  "Interesse = Zins", // wrong: interest in something, and interest on money
  "Veränderung = Wechsel", // a change, and a switch
  "wechseln = ändern", // to switch, and to alter
  "Werkstatt = Workshop", // a garage or craft shop, and mostly a training event
  "anerkennen = erkennen", // to acknowledge, and to identify
  "fortsetzen = weitergehen", // to continue something, and to go on
  "heraus = hinaus", // out towards the speaker, and out away from them
  "Hitze = Wärme", // heat, and warmth
  "Moment = Zeitpunkt", // a moment, and a point in time
  "außen = draußen", // on the outside, and outdoors
  "eigenständig = selbstständig", // the second also means self-employed
  "worum = worüber", // what it is about, and what one talks about
  "wofür = wozu", // what something is for, and why
  "Bezug = Referenz", // a relation to something (or a cover), and a recommendation
  "Bezugnahme = Referenz", // the act of referring, and a recommendation
  "anrichten = bereiten", // to do damage or dress a dish, and to give or prepare
  "ankündigen = verkünden", // to give notice of, and to proclaim
  "Einführung = Einleitung", // an introduction to a subject or product, and of a text
  "Abteilung = Fachbereich", // a department of a firm, and a university faculty
  "konstant = stetig", // unchanging, and steadily continuing
  "Konkurrenz = Wettbewerb", // rivals, and a contest
  "Anschluss = Verbindung", // a connection to a network or train, and a link in general
  "Klang = Ton", // the quality of a sound, and a tone (or clay)
  "bedrohen = drohen", // to threaten someone (with an object), and to threaten to happen
  "Zugang = Zugriff", // a way in, and access to data
  "stützen = unterstützen", // to prop up, and to help
  "Bescheinigung = Zertifikat", // a written confirmation, and a certificate of a qualification
  "medizinisch = ärztlich", // to do with medicine, and with a doctor
  "gewinnen = siegen", // to win something, and to be victorious
  "Homepage = Webseite", // a start page, and any web page
  "Einspruch = Einwand", // a formal appeal, and any objection
];

it("finds exactly these pairs in curriculum/", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });
  const vocabulary = Object.values(files).flatMap((file) => file.vocabulary);
  const found: string[] = [];
  for (let i = 0; i < vocabulary.length; i++) {
    for (let j = i + 1; j < vocabulary.length; j++) {
      const [a, b] = [vocabulary[i]!, vocabulary[j]!];
      if (isPair(a, b)) found.push([a.lemma, b.lemma].sort().join(" = "));
    }
  }
  expect(found.sort()).toEqual([...NOT_YET_DOUBTED.trim().split("\n"), ...DOUBTFUL].sort());
}, 30_000);

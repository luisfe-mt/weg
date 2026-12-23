import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { Card } from "../ports/card-store";
import type { Rating, Review } from "../ports/review-log";
import { createFixedClock } from "../test/fakes/clock";
import { germanForm, gradeTyped, knownLemmas, newCardsForToday, otherLemmas, review } from "./scheduler";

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
    expect(gradeTyped(item, typed, others)).toEqual({ rating: "good", reasons: [] });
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
    expect(gradeTyped(item, typed, others)).toEqual({ rating: "hard", reasons });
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
    expect(gradeTyped(item, typed, others)).toEqual({ rating: "again", reasons: [] });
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
      expect(gradeTyped(written, typed, others)).toEqual({ rating: "good", reasons: [] });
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
      expect(gradeTyped(item, typed, lemmas)).toEqual({ rating: "again", reasons: [] });
    });

    it.each([
      [one, "eim"],
      [give, "gebem"],
      // Only the capital is wrong, although the small word is a lemma too.
      [food, "das essen"],
    ])("rates %o typed as %s hard", (item, typed) => {
      expect(gradeTyped(item, typed, lemmas)).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    // Both spellings of an adverb that has two: a final -e or -s, or dar- shortened to dr-.
    const variants = [
      ["gerne", "gern"],
      ["vorne", "vorn"],
      ["nochmals", "nochmal"],
      ["darin", "drin"],
      ["daran", "dran"],
    ].flatMap(([long, short]) => [[long!, short!], [short!, long!]]);
    const adverb = (lemma: string): VocabularyItem => ({ ...base, id: `v-${lemma}`, lemma, frequencyRank: 1, pos: "adverb" });

    it.each(variants)("rates the adverb %s typed as %s hard, although both are lemmas", (lemma, typed) => {
      expect(gradeTyped(adverb(lemma), typed, new Set([lemma, typed]))).toEqual({ rating: "hard", reasons: ["typo"] });
    });

    it.each(variants)("rates %s typed as %s again when it is not an adverb", (lemma, typed) => {
      expect(gradeTyped(adjective(lemma, 1), typed, new Set([lemma, typed]))).toEqual({ rating: "again", reasons: [] });
    });

    it.each([
      // Another letter at the end, and an ending that is not the only difference.
      ["dann", "denn"],
      ["gerne", "gerns"],
      // "dr" for "dar" counts only at the start of the word.
      ["sodar", "sodr"],
    ])("rates the adverb %s typed as %s again", (lemma, typed) => {
      expect(gradeTyped(adverb(lemma), typed, new Set([lemma, typed])).rating).toBe("again");
    });

    it("collects the lemmas of the sublevel and the ones already known", () => {
      expect(otherLemmas(sublevel([one, give]), new Set(["vor"]))).toEqual(new Set(["ein", "geben", "vor"]));
    });
  });
});

// What the adverb spelling patterns let through, as "lemma of the item <- lemma typed".
const SAME_WORD = [
  "daran <- dran", "dran <- daran", "darin <- drin", "drin <- darin", "gern <- gerne", "gerne <- gern",
  "nochmal <- nochmals", "nochmals <- nochmal", "vorn <- vorne", "vorne <- vorn",
];
// These fit the same patterns but mean something else, so they are graded more kindly than they
// should be. Listed so that the cost of the patterns is visible and cannot grow unnoticed.
const OTHER_MEANING = [
  "erstmal <- erstmals", "erstmals <- erstmal", "etwa <- etwas", "lange <- lang", "links <- link",
  "morgen <- morgens", "morgens <- morgen", "nicht <- nichts", "rechts <- recht",
];
const ADVERB_PAIRS = [...SAME_WORD, ...OTHER_MEANING].sort();

describe("every word in curriculum/", () => {
  const files = import.meta.glob<Sublevel>("../../curriculum/*.json", { eager: true, import: "default" });

  it.each(Object.entries(files))(
    "%s: its own form is good, and no other lemma passes as a typo",
    (_, file) => {
      const lemmas = otherLemmas(file, new Set());
      const wrong: string[] = [];
      for (const item of file.vocabulary) {
        const own = germanForm(item);
        if (gradeTyped(item, own, lemmas).rating !== "good") wrong.push(`${item.id} rejects ${own}`);
        for (const other of lemmas) {
          // A lemma that differs only in capitals (Essen, essen) is a slip of the same word.
          if (other.toLowerCase() === item.lemma.toLowerCase()) continue;
      // Two letters apart in length is never a slip; skipping those keeps the test quick.
      if (Math.abs(other.length - item.lemma.length) > 1) continue;
          const typed = own.replace(item.lemma, () => other);
          if (item.pos === "adverb" && ADVERB_PAIRS.includes(`${item.lemma} <- ${other}`)) continue;
          if (gradeTyped(item, typed, lemmas).reasons.includes("typo")) wrong.push(`${item.id} takes ${typed}`);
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
      if (gradeTyped(item, other, lemmas).reasons.includes("typo")) passed.add(`${item.lemma} <- ${other}`);
    }
  }
  expect([...passed].sort()).toEqual(ADVERB_PAIRS);
}, 30_000);

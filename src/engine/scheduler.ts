// Vocabulary scheduling: FSRS (ADR 0005) plus Weg's own rules around it. Nothing here saves
// anything; the caller stores the returned cards, review rows and error entries.
import { createEmptyCard, fsrs, Rating as Grade, State, type Card as FsrsCard } from "ts-fsrs";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { Card, CardDirection, CardState } from "../ports/card-store";
import type { Clock, IsoTime } from "../ports/clock";
import type { ErrorEntry } from "../ports/error-log";
import type { Rating, Review } from "../ports/review-log";
import { nextMidnight } from "./local-day";
import { normaliseAnswer } from "./normalise";

/** North star section 6, module 1: about 10 new a day. An item is one word, so two cards. */
export const NEW_ITEMS_PER_DAY = 10;

/**
 * A card whose word had to be shown is due again within this many local days, from the start of
 * that day, so that a session at any hour finds it (LuisFe). FSRS counts Hard as a success and
 * would put a well-known card off for months.
 */
export const SHOWN_WORD_DUE_DAYS = 1;

const DIRECTIONS: readonly CardDirection[] = ["production", "recognition"];

// Fuzz off, so the same answer at the same time always gives the same due date. Every call
// passes `now`: ts-fsrs would otherwise read the machine's clock.
const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: false });

const GRADES = { again: Grade.Again, hard: Grade.Hard, good: Grade.Good, easy: Grade.Easy } as const;
const STATES: Record<CardState, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};
const STATE_NAMES: Record<State, CardState> = {
  [State.New]: "new",
  [State.Learning]: "learning",
  [State.Review]: "review",
  [State.Relearning]: "relearning",
};

function toFsrs(card: Card): FsrsCard {
  return {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    // Unused: ts-fsrs works out the elapsed days from last_review.
    elapsed_days: 0,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: STATES[card.state],
    last_review: card.lastReview === null ? undefined : new Date(card.lastReview),
  };
}

function fromFsrs(card: FsrsCard, identity: Pick<Card, "itemId" | "direction" | "lemma" | "suspended">): Card {
  const { itemId, direction, lemma, suspended } = identity;
  return {
    itemId,
    direction,
    lemma,
    suspended,
    state: STATE_NAMES[card.state],
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    lastReview: card.last_review?.toISOString() ?? null,
  };
}

/**
 * How far after "now" a last review may lie before the clock of that day counts as wrong. A clock
 * corrected by seconds or an hour must not bring back a card that was just answered.
 */
export const CLOCK_AHEAD_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * What is due, for `CardStore.due`: every card whose due date has come, and every card last
 * reviewed so far after now that its due date says nothing. Answering one sets it right.
 */
export function dueBounds(clock: Clock): [at: IsoTime, reviewedAfter: IsoTime] {
  const now = clock.now().getTime();
  return [new Date(now).toISOString(), new Date(now + CLOCK_AHEAD_MARGIN_MS).toISOString()];
}

/**
 * Whether a card in use was last answered more than the margin after now: the computer's date was
 * set back since, or was ahead back then. Cards, not the log: answering such a card ends it.
 */
export function clockLooksSetBack(cards: readonly Pick<Card, "lastReview" | "suspended">[], clock: Clock): boolean {
  const [, limit] = dueBounds(clock);
  return cards.some((card) => !card.suspended && card.lastReview !== null && card.lastReview > limit);
}

/** The items answered for the very first time on `day`. */
function introducedOn(day: string, reviews: readonly Review[]): string[] {
  const firstDay = new Map<string, string>();
  for (const r of reviews) {
    if (r.previousState !== "new") continue;
    const earliest = firstDay.get(r.itemId);
    if (earliest === undefined || r.day < earliest) firstDay.set(r.itemId, r.day);
  }
  return [...firstDay].filter(([, d]) => d === day).map(([itemId]) => itemId);
}

const rank = (item: VocabularyItem) => (Number.isFinite(item.frequencyRank) ? item.frequencyRank : Infinity);

/**
 * The cards to add now: two for each new item, most frequent first. Save them before they are
 * answered. A saved card that was never answered is due, so it comes back that way (see
 * `shownNewCards`) and still counts against the ten. `reviews` is the log, or at least the first
 * answers of every item that had one today (`list({ introducedOn })`).
 */
export function newCardsForToday(
  sublevel: Sublevel,
  cards: readonly Card[],
  known: ReadonlySet<string>,
  clock: Clock,
  reviews: readonly Review[],
): Card[] {
  const hasCard = new Set(cards.map((c) => c.itemId));
  const answered = new Set(cards.filter((c) => c.state !== "new").map((c) => c.itemId));
  const waiting = new Set(cards.filter((c) => !c.suspended && !answered.has(c.itemId)).map((c) => c.itemId));
  const room = NEW_ITEMS_PER_DAY - waiting.size - introducedOn(clock.localDay().key, reviews).length;

  return sublevel.vocabulary
    .filter((item) => !hasCard.has(item.id) && !known.has(item.lemma))
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, room))
    .flatMap((item) => cardsFor(item, clock));
}

/** The two cards of an item, not answered yet. The caller checks that it has none. */
export function cardsFor(item: VocabularyItem, clock: Clock): Card[] {
  const empty = createEmptyCard(clock.now());
  return DIRECTIONS.map((direction) =>
    fromFsrs(empty, { itemId: item.id, direction, lemma: item.lemma, suspended: false }),
  );
}

/**
 * The never-answered cards to show today. More words can be waiting than one day takes, because a
 * tapped word is always saved: the longest waiting come first, up to ten with those already
 * started today. The second card of a word that was started always passes. `cards` is every
 * card and `reviews` as for `newCardsForToday`.
 */
export function shownNewCards(cards: readonly Card[], reviews: readonly Review[], clock: Clock): Card[] {
  const open = cards.filter((c) => !c.suspended && c.state === "new");
  const started = new Set(cards.filter((c) => c.state !== "new").map((c) => c.itemId));
  const room = NEW_ITEMS_PER_DAY - introducedOn(clock.localDay().key, reviews).length;
  const oldestFirst = [...open].sort((a, b) => a.due.localeCompare(b.due) || a.itemId.localeCompare(b.itemId));
  const fresh = new Set(oldestFirst.filter((c) => !started.has(c.itemId)).map((c) => c.itemId));
  const shown = new Set([...fresh].slice(0, Math.max(0, room)));
  return oldestFirst.filter((c) => started.has(c.itemId) || shown.has(c.itemId));
}

/**
 * The words the learner meets as new today: those shown as new cards and those already answered
 * for the first time. A word still waiting for another day is not among them.
 */
export function todaysNewLemmas(cards: readonly Card[], reviews: readonly Review[], clock: Clock): string[] {
  const items = new Set([
    ...introducedOn(clock.localDay().key, reviews),
    ...shownNewCards(cards, reviews, clock).map((c) => c.itemId),
  ]);
  return [...new Set(cards.filter((c) => !c.suspended && items.has(c.itemId)).map((c) => c.lemma))];
}

export interface Answer {
  /** The card's item, for the error entry. */
  item: VocabularyItem;
  answeredBy: Review["answeredBy"];
  /** What the learner typed or said; absent when they only rated themselves. */
  typed?: string;
  /** The card's word was shown to them: see `ratingWhenShown`. */
  shown?: boolean;
}

export interface ReviewResult {
  card: Card;
  review: Review;
  /** Set only on a lapse: a learned card that was forgotten. */
  error?: ErrorEntry;
}

/** Brings a card forward to the limit for a shown word. An earlier time stays. */
function dueSoon(card: Card, clock: Clock): Card {
  let latest = clock.now().getTime();
  for (let day = 0; day < SHOWN_WORD_DUE_DAYS; day++) latest = nextMidnight(latest, clock);
  if (Date.parse(card.due) <= latest) return card;
  // FSRS works from `lastReview`, not from this; it only has to agree with `due`.
  return { ...card, due: new Date(latest).toISOString(), scheduledDays: SHOWN_WORD_DUE_DAYS };
}

export function review(card: Card, rating: Rating, clock: Clock, answer: Answer): ReviewResult {
  const now = clock.now();
  const at = now.toISOString();
  // A last review after now means the clock was wrong then. FSRS refuses a negative interval, so
  // it counts as just now.
  const lastReview = card.lastReview !== null && Date.parse(card.lastReview) > now.getTime() ? at : card.lastReview;
  const next = fromFsrs(scheduler.next(toFsrs({ ...card, lastReview }), now, GRADES[rating]).card, card);
  const result: ReviewResult = {
    card: answer.shown ? dueSoon(next, clock) : next,
    review: {
      itemId: card.itemId,
      direction: card.direction,
      rating,
      at,
      day: clock.localDay(now).key,
      answeredBy: answer.answeredBy,
      previousState: card.state,
    },
  };
  if (card.state === "review" && rating === "again") {
    result.error = {
      at,
      source: "srs",
      sublevelId: answer.item.sublevel,
      tags: [],
      itemId: card.itemId,
      wrong: answer.typed ?? "",
      right: germanForm(answer.item),
    };
  }
  return result;
}

const withoutSich = (text: string) => text.replace(/^sich /i, "");

/** "Geflüchtete", as after der and die. The lemma is that, or the form after ein, with -r. */
const weakForm = (item: VocabularyItem) => item.lemma.replace(/r$/, "");

/**
 * An answer for a noun declined like an adjective (der Geflüchtete, ein Geflüchteter, die
 * Geflüchteten), whose ending goes with the article before it.
 */
function readAdjectival(typed: string, item: VocabularyItem) {
  const words = typed.split(/[\s,;/]+/).filter(Boolean);
  const first = words[0]?.toLowerCase() ?? "";
  const article = ["der", "die", "das", "ein", "eine"].includes(first) ? first : "";
  if (article) words.shift();
  const noun = words.shift() ?? "";
  const die = words[0]?.toLowerCase() === "die";
  if (die) words.shift();
  const plural = words.join(" ");
  const weak = weakForm(item);
  const strong = `${weak}r`;
  const expected = article === "" || article === "ein" ? strong : weak;
  // "die" needs the -n; "zwei Geflüchtete" is a plural too.
  const pluralRight = die ? plural === `${weak}n` : plural === weak || plural === `${weak}n`;
  const pluralLeftOut = !die && plural === "";
  return { article, noun, weak, strong, expected, pluralRight, pluralLeftOut };
}

function compareAdjectival(typed: string, item: VocabularyItem, others: ReadonlySet<string>): GradeReason[] | null {
  const { article, noun, weak, strong, expected, pluralRight } = readAdjectival(typed, item);
  // Both endings are the card's word; the wrong one for this article is an article mistake.
  const own = noun === weak || noun === strong;
  // The plural alone is not the singular.
  const real = [...others, `${weak}n`];
  // Without an article there is no telling which ending was meant, so a slip in either counts.
  const reasons = own ? [] : (compareWord(noun, expected, real) ?? (article ? null : compareWord(noun, weak, real)));
  if (!reasons) return null;
  const fits = article !== "" && article !== "das" && (!own || noun === expected);
  return [...(fits ? [] : (["article"] as const)), ...reasons, ...(pluralRight ? [] : (["plural"] as const))];
}

/** The nominative endings that fit each article; "die" is the plural too. */
const FITTING: Record<string, readonly string[]> = {
  der: ["e"],
  die: ["e", "en"],
  das: ["e"],
  ein: ["er", "es"],
  eine: ["e"],
};

/** What the endings go on; null when the word takes none (rosa, super). */
function adjectiveStem(item: VocabularyItem & { pos: "adjective" }): string | null {
  if (item.stem !== undefined) return item.stem;
  if (item.lemma.endsWith("a")) return null;
  // dunkel, dunkle and teuer, teure drop an e; sicher, sichere keeps it.
  if (/[^aeiouäöü]el$|[ae]uer$/.test(item.lemma)) return item.lemma.slice(0, -2) + item.lemma.slice(-1);
  // leise, erste: the -e goes before another ending is added.
  return item.lemma.replace(/e$/, "");
}

/** The forms with an ending; none for a word that takes no ending. */
export function adjectiveForms(item: VocabularyItem & { pos: "adjective" }): string[] {
  const stem = adjectiveStem(item);
  return stem === null ? [] : ["e", "er", "en", "em", "es"].map((ending) => stem + ending);
}

/** An adjective answer: an optional article, then the word, perhaps with an ending. */
function readAdjective(typed: string, item: VocabularyItem & { pos: "adjective" }) {
  const [, first, word = typed] = /^(der|die|das|ein|eine) (.+)$/i.exec(typed) ?? [];
  const article = first?.toLowerCase();
  const stem = adjectiveStem(item);
  const withEndings = (endings: readonly string[]) => (stem === null ? [item.lemma] : endings.map((e) => stem + e));
  return {
    article,
    word,
    forms: adjectiveForms(item),
    /** The words that are right after this article. */
    fitting: article ? withEndings(FITTING[article]!) : [],
  };
}

function compareAdjective(
  typed: string,
  item: VocabularyItem & { pos: "adjective" },
  others: ReadonlySet<string>,
): GradeReason[] | null {
  const { article, word, forms, fitting } = readAdjective(typed, item);
  if (!article) return compareWord(typed, item.lemma, others);
  // With an article there is no doubt which word is meant, even where the form is another one too.
  if (word === item.lemma || forms.includes(word)) return fitting.includes(word) ? [] : ["article"];
  return fitting.some((form) => compareWord(word, form, others)) ? ["typo"] : null;
}

/**
 * A right form of the card's adjective without an article (erster for erste). A form that is a
 * taught word of its own (lange, später) is that word instead.
 */
function isBareForm(
  typed: string,
  item: VocabularyItem,
  others: ReadonlySet<string>,
  course: readonly VocabularyItem[],
): boolean {
  if (item.pos !== "adjective" || typed === item.lemma) return false;
  const { article, forms } = readAdjective(typed, item);
  return !article && forms.includes(typed) && !others.has(typed) && !course.some((other) => other.lemma === typed);
}

/** What the learner is asked to type: a noun with its article and, where it has one, plural. */
export function germanForm(item: VocabularyItem): string {
  if (item.pos === "verb" && item.verb.reflexive) return `sich ${withoutSich(item.lemma)}`;
  if (item.pos !== "noun") return item.lemma;
  if (item.adjectival) return `${item.article} ${weakForm(item)}, die ${weakForm(item)}n`;
  const singular = `${item.article} ${item.lemma}`;
  return item.plural === null || item.pluralOnly ? singular : `${singular}, die ${item.plural}`;
}

export type GradeReason = "article" | "plural" | "typo";

/** How a typed answer becomes a rating (ADR 0005, an assumption to revisit with review data). */
export const TYPED_RATING = {
  exact: "good",
  article: "hard",
  plural: "hard",
  typo: "hard",
  wrong: "again",
} as const satisfies Record<GradeReason | "exact" | "wrong", Rating>;

/** One letter added, missing or replaced. */
function isOneLetterOff(a: string, b: string): boolean {
  const [short, long] = [[...a], [...b]].sort((x, y) => x.length - y.length) as [string[], string[]];
  if (a === b) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  const rest = short.length === long.length ? i + 1 : i;
  // Words two or more letters apart in length leave tails of different lengths, so never match.
  return short.slice(rest).join("") === long.slice(i + 1).join("");
}

/** The words a typed answer is checked against, for `gradeTyped`. */
export function otherLemmas(sublevel: Sublevel, known: ReadonlySet<string>): Set<string> {
  return new Set([...sublevel.vocabulary.map((item) => item.lemma), ...known]);
}

const fold = (word: string) => normaliseAnswer(word).toLowerCase();

/**
 * Many adverbs have two correct spellings: with or without a final -e (gern, gerne), and dar- or
 * dr- (darin, drin). Both may be lemmas, and writing the other one is not another word. A final -s
 * is deliberately not one of them: it mostly changes the meaning (nicht, nichts). Nor is -e after
 * "st": there it makes an adjective (erst "only", erste "first"; meist, meiste).
 */
function isAdverbVariant(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return (long === `${short}e` && !short.endsWith("st")) || long.replace(/^dar/, "dr") === short;
}

/** null when the word is a different one, not a slip. */
function compareWord(
  typed: string,
  expected: string,
  others: Iterable<string>,
  isAdverb = false,
): GradeReason[] | null {
  if (typed === expected) return [];
  if (!isOneLetterOff(typed, expected)) return null;
  // One letter can turn a word into another (ein, kein), which is not a typing slip. A wrong
  // capital is one, even where the small word is a lemma of its own (Essen, essen).
  const variant = isAdverb && isAdverbVariant(fold(typed), fold(expected));
  if (!variant && fold(typed) !== fold(expected)) {
    for (const other of others) if (fold(other) === fold(typed)) return null;
  }
  return ["typo"];
}

/** A noun answer is read as: article, noun, then the plural with or without "die". */
function readNoun(typed: string, item: VocabularyItem & { pos: "noun" }) {
  const words = typed.split(/[\s,;/]+/).filter(Boolean);
  // A capital on the article only says the learner started the line with one.
  const first = words[0]?.toLowerCase() ?? "";
  const article = ["der", "die", "das"].includes(first) ? first : "";
  if (article) words.shift();
  const length = item.lemma.split(" ").length;
  const noun = words.slice(0, length).join(" ");
  const rest = words.slice(length);
  if (rest[0]?.toLowerCase() === "die") rest.shift();
  return { article, noun, plural: rest.join(" ") };
}

function compareNoun(
  typed: string,
  item: VocabularyItem & { pos: "noun" },
  others: ReadonlySet<string>,
): GradeReason[] | null {
  const { article, noun, plural } = readNoun(typed, item);
  // The plural in the singular's place is a real word too (die Wochen for die Woche).
  const real = item.plural === null ? others : [...others, item.plural];
  const reasons = compareWord(noun, item.lemma, real);
  if (!reasons) return null;

  // A plural-only noun is its own plural, so typing it once is enough.
  const pluralRight = item.pluralOnly
    ? plural === "" || plural === item.lemma
    : plural === normaliseAnswer(item.plural ?? "");

  return [
    ...(article === item.article ? [] : (["article"] as const)),
    ...reasons,
    ...(pluralRight ? [] : (["plural"] as const)),
  ];
}

/** Whether `typed` is this word, with no slip. A noun may come without article and plural. */
function isWord(typed: string, item: VocabularyItem): boolean {
  const same = (a: string, b: string) => fold(a) === fold(b);
  if (item.pos === "adjective") {
    const { article, word, fitting } = readAdjective(typed, item);
    return article ? fitting.some((form) => same(word, form)) : same(word, item.lemma);
  }
  if (item.pos === "verb" && item.verb.reflexive) return same(withoutSich(typed), withoutSich(item.lemma));
  if (item.pos !== "noun") return same(typed, item.lemma);
  if (item.adjectival) {
    const { article, noun, weak, expected, pluralRight, pluralLeftOut } = readAdjectival(typed, item);
    // As for other nouns, a missing article or plural is let through; a wrong ending is not.
    return (
      (pluralRight || pluralLeftOut) &&
      article !== "das" &&
      (same(noun, expected) || (article === "" && same(noun, weak)))
    );
  }
  const { article, noun, plural } = readNoun(typed, item);
  // A plural-only noun is its own plural.
  const expected = item.pluralOnly ? item.lemma : item.plural;
  return (
    (article === "" || article === item.article) &&
    same(noun, item.lemma) &&
    (plural === "" || (expected !== null && same(plural, expected)))
  );
}

/**
 * Either a rating, or a right answer that is not what the card asks for: another right word, or
 * the card's own adjective in another form (`otherWord` is then the card's item). There is
 * nothing to save, so ask again.
 */
export type TypedGrade =
  | {
      rating: Rating;
      /** Why a Hard answer is not Good; empty otherwise. */
      reasons: GradeReason[];
    }
  | { otherWord: VocabularyItem };

/**
 * Whether either card's word is a right answer to the other card. The engine does not judge this
 * itself: the app passes the checked list (src/content/word-pairs.ts).
 */
export type IsPair = (a: VocabularyItem, b: VocabularyItem) => boolean;

/**
 * The rating of a card whose word the learner has shown after typing another right word: the
 * meaning was known, so it is no failure, but the card's own word should come back soon (LuisFe).
 * After any other answer there is no such rating, and the word is not offered.
 */
export function ratingWhenShown(last: TypedGrade): Rating | undefined {
  return "otherWord" in last ? "hard" : undefined;
}

/**
 * `others` is required: without it "kein" would pass for "ein". Build it with `otherLemmas`.
 * `course` is the vocabulary of every sublevel, where another right word is looked up.
 */
export function gradeTyped(
  item: VocabularyItem,
  answer: string,
  others: ReadonlySet<string>,
  course: readonly VocabularyItem[],
  isPair: IsPair,
): TypedGrade {
  const whole = normaliseAnswer(answer);
  let typed = whole;
  let expected = normaliseAnswer(item.lemma);
  // "sich" is optional, whether or not the content writes it in the lemma.
  if (item.pos === "verb" && item.verb.reflexive) [typed, expected] = [withoutSich(typed), withoutSich(expected)];
  if (isBareForm(typed, item, others, course)) return { otherWord: item };
  const reasons =
    item.pos === "noun"
      ? item.adjectival
        ? compareAdjectival(typed, item, others)
        : compareNoun(typed, item, others)
      : item.pos === "adjective"
        ? compareAdjective(typed, item, others)
        : compareWord(typed, expected, others, item.pos === "adverb");
  // A typed word that is exactly another right word is not a slip, even one letter from the
  // card's: that holds for a second spelling too (gern, gerne) when the list names it.
  if (reasons?.length !== 0) {
    const otherWord = course.find(
      (other) =>
        fold(other.lemma) !== fold(item.lemma) &&
        (isWord(whole, other) || isBareForm(whole, other, others, course)) &&
        isPair(item, other),
    );
    if (otherWord) return { otherWord };
  }
  if (!reasons) return { rating: TYPED_RATING.wrong, reasons: [] };
  const [first] = reasons;
  return { rating: TYPED_RATING[first ?? "exact"], reasons };
}

/**
 * A word is known once the learner could produce it: its production card has reached review. A lapse
 * afterwards does not take the word away.
 */
export function knownLemmas(cards: readonly Card[]): Set<string> {
  return new Set(cards.filter((c) => c.direction === "production" && (c.state === "review" || c.lapses > 0)).map((c) => c.lemma));
}

// Gathers today's cards and their words. Which cards are due or new is the engine's decision
// (scheduler.ts); this only asks it in the right order and sets out the order on screen.
import { listSublevels } from "@/content/curriculum";
import type { Sublevel, VocabularyItem } from "@/content/types";
import { clockLooksSetBack, dueBounds, newCardsForToday, otherLemmas, shownNewCards } from "@/engine/scheduler";
import type { Card } from "@/ports/card-store";
import type { Services } from "../types";
import { record } from "../record";
import { unsaved } from "./saving";

/** One thing to show: a new word being introduced, or a card to answer. */
export type Entry = { item: VocabularyItem; card?: Card };

export interface Queue {
  entries: Entry[];
  /** Words with no answered card yet, for the count of new words. */
  fresh: Set<string>;
  /** Both as `gradeTyped` wants them. */
  others: Set<string>;
  course: VocabularyItem[];
}

/** The starts of the app, known by their services, in which the learner chose to go on. */
const goingOn = new WeakSet<Services>();

/** Asks no more until the app is started again. Nothing is stored. */
export function goOnDespiteClock(services: Services): void {
  goingOn.add(services);
}

/** The words the block can show: the sublevel's own and those of the ones before it. */
const reachedWords = (sublevel: Sublevel) =>
  [...listSublevels().filter((s) => s.order < sublevel.order), sublevel].flatMap((s) => s.vocabulary);

/** Asked before loading, which already saves cards under the computer's date. */
export async function isClockSetBack(sublevel: Sublevel, services: Services): Promise<boolean> {
  if (goingOn.has(services)) return false;
  const ids = new Set(reachedWords(sublevel).map((item) => item.id));
  // A card without a word cannot be answered, so it would raise the question for good.
  const due = await services.cards.due(...dueBounds(services.clock));
  return clockLooksSetBack(due.filter((card) => ids.has(card.itemId)), services.clock);
}

export async function loadQueue(sublevel: Sublevel, services: Services): Promise<Queue> {
  const { cards, clock, reviews, known } = services;
  // First, or the card of an answer still on its way would be asked again.
  await unsaved(services)?.run();

  const sublevels = listSublevels();
  const earlier = sublevels.filter((s) => s.order < sublevel.order);
  const reached = [sublevel, ...earlier].flatMap((s) => s.vocabulary);
  const items = new Map(reached.map((item) => [item.id, item]));

  const [every, log, knownLemmas] = await Promise.all([cards.all(), reviews.list({ introducedOn: clock.localDay().key }), known.all()]);
  // A card without a word cannot be shown, so it must not take one of the day's ten places.
  const stored = every.filter((card) => items.has(card.itemId));
  // New cards are saved before they are answered, and only then is it asked which to show.
  const made = newCardsForToday(sublevel, stored, knownLemmas, clock, log);
  if (made.length) await record(services, () => cards.addNew(made));
  const all = [...stored, ...made];
  const due = (await cards.due(...dueBounds(clock))).filter((card) => card.state !== "new");

  const started = new Set(all.filter((card) => card.state !== "new").map((card) => card.itemId));
  const rank = (card: Card) => items.get(card.itemId)?.frequencyRank ?? 0;
  // Longest waiting first, so tapped words lead; cards made together go by frequency.
  const unanswered = shownNewCards(all, log, clock).sort(
    (a, b) => a.due.localeCompare(b.due) || rank(a) - rank(b) || a.itemId.localeCompare(b.itemId),
  );

  const entry = (card: Card): Entry[] => {
    const item = items.get(card.itemId);
    return item ? [{ item, card }] : [];
  };
  // Each new word is introduced and recognised; typing them all comes after, from memory.
  const recognise = unanswered
    .filter((card) => card.direction === "recognition")
    .flatMap(entry)
    .flatMap((e) => (started.has(e.item.id) ? [e] : [{ item: e.item }, e]));
  const produce = unanswered.filter((card) => card.direction === "production").flatMap(entry);

  return {
    entries: [...due.flatMap(entry), ...recognise, ...produce],
    fresh: new Set(unanswered.map((card) => card.itemId).filter((id) => !started.has(id))),
    others: otherLemmas(sublevel, new Set([...knownLemmas, ...reached.map((item) => item.lemma)])),
    course: [sublevel, ...sublevels].flatMap((s) => s.vocabulary),
  };
}

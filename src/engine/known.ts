// Which words the learner knows, so that the coverage check (./coverage) has something to measure
// against.
import type { Sublevel } from "../content/types.ts";
import type { CardStore } from "../ports/card-store.ts";
import type { KnownLemmas } from "../ports/known-lemmas.ts";
import { knownLemmas } from "./scheduler.ts";

/** The vocabulary of every sublevel before `current`: a learner who starts here is taken to know it. */
export const wordsBefore = (current: Sublevel, sublevels: readonly Sublevel[]): string[] =>
  sublevels.filter((s) => s.order < current.order).flatMap((s) => s.vocabulary.map((item) => item.lemma));

/**
 * Adds `wordsBefore(current)` and the words whose cards have been learned. Safe to run again: call it when a session
 * starts and after the reviews.
 */
export async function updateKnownWords(
  current: Sublevel,
  sublevels: readonly Sublevel[],
  { known, cards }: { known: KnownLemmas; cards: CardStore },
): Promise<void> {
  await known.add([...wordsBefore(current, sublevels), ...knownLemmas(await cards.all())]);
}

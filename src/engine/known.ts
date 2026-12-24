// Which words the learner knows, so that the coverage check (./coverage) has something to measure
// against.
import type { Sublevel } from "../content/types";
import type { CardStore } from "../ports/card-store";
import type { KnownLemmas } from "../ports/known-lemmas";
import { knownLemmas } from "./scheduler";

/**
 * Adds the vocabulary of every sublevel before `current`, which a learner who starts here is taken
 * to know, and the words whose cards have been learned. Safe to run again: call it when a session
 * starts and after the reviews.
 */
export async function updateKnownWords(
  current: Sublevel,
  sublevels: readonly Sublevel[],
  { known, cards }: { known: KnownLemmas; cards: CardStore },
): Promise<void> {
  const earlier = sublevels
    .filter((s) => s.order < current.order)
    .flatMap((s) => s.vocabulary.map((item) => item.lemma));
  await known.add([...earlier, ...knownLemmas(await cards.all())]);
}

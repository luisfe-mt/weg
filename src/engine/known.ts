// Which words the learner knows, so that the coverage check (./coverage) has something to measure
// against.
import type { Sublevel } from "../content/types";
import type { CardStore } from "../ports/card-store";
import type { KnownLemmas } from "../ports/known-lemmas";
import { knownLemmas } from "./scheduler";

/**
 * Sets the known words to (a) those learned by the learner's own answers, whatever the sublevel, and
 * (b) the vocabulary of every sublevel before `current`, which a learner there is taken to know.
 * Only (b) is an assumption, so only it follows a corrected sublevel, down and up. Both are worked
 * out again each time, so nothing has to be stored about where a word came from. Safe to run again:
 * call it when a session starts and after the reviews.
 */
export async function updateKnownWords(
  current: Sublevel,
  sublevels: readonly Sublevel[],
  { known, cards }: { known: KnownLemmas; cards: CardStore },
): Promise<void> {
  const earlier = sublevels
    .filter((s) => s.order < current.order)
    .flatMap((s) => s.vocabulary.map((item) => item.lemma));
  const words = new Set([...earlier, ...knownLemmas(await cards.all())]);
  await known.remove([...(await known.all())].filter((lemma) => !words.has(lemma)));
  await known.add(words);
}

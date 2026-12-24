// Which of the learner's known words the Generator is offered. It is only ever told words the
// learner knows; when there are too many for one request, the nearest to today come first.
import type { Sublevel, VocabularyItem } from "../content/types";
import type { LemmaTables } from "../ports/lemma-source";

/** A longer list costs more tokens than a free-tier minute allows. The evals cap theirs here too. */
export const MAX_LISTED_WORDS = 900;

export interface ListedWordsInput {
  /** Every word the learner knows today, today's new ones included. */
  known: ReadonlySet<string>;
  /** Lemmas of today's new cards. */
  newLemmas: readonly string[];
  sublevel: Sublevel;
  earlierSublevels: readonly Sublevel[];
  /** Ranks the known words that no sublevel up to today teaches. */
  lemmas: LemmaTables["lemmas"];
}

/**
 * At most 900 of the known words, in alphabetical order. Today's new words come first, then this
 * sublevel's, then all others; within each group the most frequent first.
 */
export function listedWords({ known, newLemmas, sublevel, earlierSublevels, lemmas }: ListedWordsInput): string[] {
  const rank = new Map<string, number>();
  const note = (item: VocabularyItem) =>
    rank.set(item.lemma, Math.min(item.frequencyRank, rank.get(item.lemma) ?? Infinity));
  [...earlierSublevels, sublevel].flatMap((s) => s.vocabulary).forEach(note);
  const rankOf = (word: string) => rank.get(word) ?? lemmas.get(word)?.rank ?? Infinity;

  const today = new Set(newLemmas);
  const here = new Set(sublevel.vocabulary.map((item) => item.lemma));
  const group = (word: string) => (today.has(word) ? 0 : here.has(word) ? 1 : 2);

  return (
    [...known]
      // Two words without a rank give NaN here, which `||` passes on to the spelling.
      .sort((a, b) => group(a) - group(b) || rankOf(a) - rankOf(b) || (a < b ? -1 : 1))
      .slice(0, MAX_LISTED_WORDS)
      .sort()
  );
}

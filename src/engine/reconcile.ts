// Content keeps changing under stored learner data. This says what to do about it when a
// sublevel's specVersion is not the one last seen. Nothing is ever deleted.
import type { Sublevel } from "../content/types";
import type { Card } from "../ports/card-store";
import type { ErrorEntry } from "../ports/error-log";

/** specVersion last seen per sublevel id. */
type Seen = Readonly<Record<string, number>>;

export interface Reconciliation {
  /** Cards to save as suspended: the content no longer has their word. */
  suspend: Card[];
  /** Cards to save as active again: their word is back. */
  restore: Card[];
  /** Grammar points the error log names that the content no longer has. Only reported. */
  removedGrammarIds: string[];
  /** To store once the cards are saved, and not before. */
  seen: Record<string, number>;
}

/** Also true for an older version than the one seen: an older Weg was installed again. */
export function versionsChanged(seen: Seen, sublevels: readonly Sublevel[]): boolean {
  return sublevels.some((s) => seen[s.id] !== s.specVersion);
}

/**
 * `sublevels` is every sublevel, so that a word which moved to another one is not taken as
 * removed. New words and grammar points need no action: whoever reads the content finds them.
 */
export function reconcile({
  seen,
  sublevels,
  cards,
  errors,
}: {
  seen: Seen;
  sublevels: readonly Sublevel[];
  cards: readonly Card[];
  errors: readonly ErrorEntry[];
}): Reconciliation {
  const next = { ...seen, ...Object.fromEntries(sublevels.map((s) => [s.id, s.specVersion])) };
  if (!versionsChanged(seen, sublevels)) return { suspend: [], restore: [], removedGrammarIds: [], seen: next };

  const words = new Set(sublevels.flatMap((s) => s.vocabulary.map((item) => item.id)));
  const grammar = new Set(sublevels.flatMap((s) => s.grammar.map((point) => point.id)));
  return {
    suspend: cards.filter((c) => !c.suspended && !words.has(c.itemId)).map((c) => ({ ...c, suspended: true })),
    // A card that could not be read also comes as suspended, with no lemma. Saving it would
    // write over what is stored, so it is left alone.
    restore: cards
      .filter((c) => c.suspended && c.lemma !== "" && words.has(c.itemId))
      .map((c) => ({ ...c, suspended: false })),
    removedGrammarIds: [...new Set(errors.flatMap((e) => e.grammarPointId ?? []))]
      .filter((id) => !grammar.has(id))
      .sort(),
    seen: next,
  };
}

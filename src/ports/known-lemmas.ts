/** The base words the learner knows, which the coverage check measures a text against. */
export interface KnownLemmas {
  all(): Promise<ReadonlySet<string>>;
  /** Adding a lemma that is already known changes nothing. */
  add(lemmas: Iterable<string>): Promise<void>;
  /** The table only holds what ../engine/known works out, so removing loses nothing the learner did. */
  remove(lemmas: Iterable<string>): Promise<void>;
}

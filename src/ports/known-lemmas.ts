/** The base words the learner knows, which the coverage check measures a text against. */
export interface KnownLemmas {
  all(): Promise<ReadonlySet<string>>;
  /** Adding a lemma that is already known changes nothing. */
  add(lemmas: Iterable<string>): Promise<void>;
}

// The tables in data/lemma/ (ADR 0007), in the shape scripts/lib/lemma.mjs parses them into,
// so the app and the content checks can follow the same lookup rules.
export interface LemmaEntry {
  rank: number;
  perMillion: number;
  pos: string[];
  genders: string[];
  plurals: string[];
}

export interface LemmaTables {
  /** Keyed by lemma. */
  lemmas: ReadonlyMap<string, LemmaEntry>;
  /** Word form to every lemma it may belong to. */
  forms: ReadonlyMap<string, readonly string[]>;
  /** data/names/: words that are only a name. Without it, a generated text has no names. */
  names?: ReadonlySet<string>;
}

export interface LemmaSource {
  load(): Promise<LemmaTables>;
}

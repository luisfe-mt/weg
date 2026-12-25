import type { IsoTime } from "./clock";

/** The tags of schemas/gold-correction.schema.json. "style" is acceptable German, never an error. */
export type ErrorTag =
  | "case"
  | "gender"
  | "word-order"
  | "verb-form"
  | "spelling"
  | "lexical"
  | "punctuation"
  | "style";

export type ErrorSource = "srs" | "drill" | "coach" | "languagetool";

export interface ErrorEntry {
  at: IsoTime;
  source: ErrorSource;
  sublevelId: string;
  /** Empty when nothing says what kind of error it was, as with a forgotten card. */
  tags: ErrorTag[];
  grammarPointId?: string;
  /** The vocabulary item, for a lapse. */
  itemId?: string;
  /** What the learner produced; empty when they only rated themselves. */
  wrong: string;
  right: string;
  /**
   * Both checkers see a mistake here but not which fix is right: only `tags` says something, `right` is
   * empty, and no reader may treat the entry as a confirmed form.
   */
  unconfirmed?: boolean;
}

export interface ErrorLog {
  add(entries: readonly ErrorEntry[]): Promise<void>;
  /** Oldest first. */
  list(filter?: { since?: IsoTime }): Promise<ErrorEntry[]>;
}

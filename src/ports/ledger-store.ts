import type { IsoTime } from "./clock";

export type Skill = "srs" | "grammar" | "input" | "speaking" | "writing" | "gate" | "mensch";

/** One stretch of time on task, as it is handed in. */
export interface NewLedgerEntry {
  startedAt: IsoTime;
  seconds: number;
  sublevelId: string;
  skill: Skill;
}

/** A stored entry. */
export interface LedgerEntry extends NewLedgerEntry {
  /**
   * Local day, YYYY-MM-DD, where the learner was when it was stored. Group by this: working the day
   * out again from `startedAt` moves past entries after a flight.
   */
  day: string;
}

/** Append-only: there is no update or delete. */
export interface LedgerStore {
  append(entry: NewLedgerEntry): Promise<void>;
  /** Oldest first; all sublevels when no filter is given. */
  list(filter?: { sublevelId?: string }): Promise<LedgerEntry[]>;
}

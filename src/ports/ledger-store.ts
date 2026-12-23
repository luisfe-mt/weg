import type { IsoTime } from "./clock";

export type Skill = "srs" | "grammar" | "input" | "speaking" | "writing" | "gate" | "mensch";

/** One stretch of time on task. */
export interface LedgerEntry {
  startedAt: IsoTime;
  seconds: number;
  sublevelId: string;
  skill: Skill;
}

/** Append-only: there is no update or delete. */
export interface LedgerStore {
  append(entry: LedgerEntry): Promise<void>;
  /** Oldest first; all sublevels when no filter is given. */
  list(filter?: { sublevelId?: string }): Promise<LedgerEntry[]>;
}

import type { IsoTime } from "./clock";

/** "needs-review": the Examiner was not sure, so the gate is neither passed nor failed yet. */
export type GateOutcome = "pass" | "fail" | "needs-review";

/** The Examiner's score for one criterion of one task. Strings are already sanitised. */
export interface GateScore {
  taskId: string;
  criterion: string;
  band: number;
  reason: string;
  confidence: "high" | "low";
  model: string;
  promptVersion: string;
  /** A human rater's band, added later. It stands beside `band` and never replaces it. */
  humanBand?: number;
  raterNote?: string;
}

/** One sitting of a gate test. */
export interface GateResult {
  id: string;
  at: IsoTime;
  sublevelId: string;
  /** 0 to 100, not rounded. A practice score, never a certificate. */
  totalPercent: number;
  /** As decided by the gate engine when the test was scored. A later human band does not change it. */
  outcome: GateOutcome;
  /** Scores from the Examiner only; tasks with a fixed key count in the total alone. */
  scores: GateScore[];
}

export type NewGateResult = Omit<GateResult, "id" | "scores"> & {
  scores: Omit<GateScore, "humanBand" | "raterNote">[];
};

/** Every attempt is kept: nothing is removed, and only the human rating can be written later. */
export interface GateStore {
  /** The store assigns the id. The result and its scores are written together or not at all. */
  save(result: NewGateResult): Promise<GateResult>;
  /** Oldest first; every sublevel when no filter is given. */
  list(filter?: { sublevelId?: string }): Promise<GateResult[]>;
  /** Sets the human rating of one score, replacing an earlier one. Rejects if there is no such score. */
  rate(
    resultId: string,
    score: { taskId: string; criterion: string },
    rating: { humanBand: number; raterNote?: string },
  ): Promise<void>;
}

// Where the learner is on the one path from A1.1 to C1.2 (north star, sections 4 and 5). Which gate
// attempt passed is not decided here: that is the gate engine's rule, and this takes its answer.
import type { Sublevel, SublevelId } from "../content/types";
import type { Clock, IsoTime } from "../ports/clock";
import type { GateResult } from "../ports/gate-store";
import type { LedgerEntry } from "../ports/ledger-store";
import { currentSublevel } from "./lesson";
import { gateUnlocked, summarise } from "./ledger";

/** One passed gate. `percent` is the practice score. */
export interface PassedGate {
  percent: number;
  at: IsoTime;
}

export type GateSitting = Pick<GateResult, "sublevelId" | "at" | "totalPercent" | "outcome">;

/**
 * `before` lies before where the learner started and `ahead` is not open yet. Neither is `done`:
 * only a passed gate is.
 */
export type StepState = "done" | "before" | "current" | "ahead";

export interface PathStep {
  sublevel: Sublevel;
  state: StepState;
  /** The first pass of this sublevel's gate, only for `done`. */
  passed?: PassedGate;
}

export type NextStep =
  | { kind: "sessions"; sublevelId: SublevelId; hoursLeft: number }
  | { kind: "gate"; sublevelId: SublevelId; hoursLeft: number }
  | { kind: "finished" };

export interface PathState {
  /** All sublevels in path order. */
  steps: PathStep[];
  /** Absent once the last gate is passed. */
  current?: Sublevel;
  next: NextStep;
}

export interface PathInput {
  sublevels: readonly Sublevel[];
  /** The `currentSublevelId` setting: where the learner is, as far as storage knows. */
  storedId: string | undefined;
  /** Every stored gate sitting. Only a "pass" counts: "needs-review" opens nothing. */
  results: readonly GateSitting[];
  ledger: readonly LedgerEntry[];
  clock: Clock;
}

export function learningPath({ sublevels, storedId, results, ledger, clock }: PathInput): PathState {
  const ordered = [...sublevels].sort((a, b) => a.order - b.order);
  const passes = new Map<string, PassedGate>();
  for (const { sublevelId, at, totalPercent, outcome } of results) {
    if (outcome !== "pass") continue;
    const first = passes.get(sublevelId);
    if (!first || at < first.at) passes.set(sublevelId, { at, percent: totalPercent });
  }

  const start = currentSublevel(ordered, storedId);
  // The next sublevel opens only after a passed gate, so the learner is at the first one from their
  // start that has none. Nothing later is looked at, so a stray pass further on opens nothing.
  const current = ordered.find((s) => s.order >= start.order && !passes.has(s.id));

  const steps = ordered.map((sublevel): PathStep => {
    const pass = passes.get(sublevel.id);
    if (pass) return { sublevel, state: "done", passed: pass };
    if (sublevel === current) return { sublevel, state: "current" };
    return { sublevel, state: sublevel.order < start.order ? "before" : "ahead" };
  });

  if (!current) return { steps, next: { kind: "finished" } };

  const seconds = summarise(ledger, clock, current.id).totalSeconds;
  // Only full hours count as done, as on Today.
  const hoursLeft = Math.max(0, current.hoursBudget - Math.floor(seconds / 3600));
  const kind = gateUnlocked(seconds, current.hoursBudget) ? "gate" : "sessions";
  return { steps, current, next: { kind, sublevelId: current.id, hoursLeft } };
}

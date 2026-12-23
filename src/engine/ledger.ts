// Time on task: how much was done per skill and day, and whether that unlocks the gate. Entries are
// only ever added (LedgerStore has no update or delete); this module just reads them.
import type { Clock } from "../ports/clock";
import type { LedgerEntry, Skill } from "../ports/ledger-store";

/** North star section 6, module 6: the gate unlocks when the sublevel's hours are 90% done. */
export const GATE_UNLOCK_PERCENT = 90;

const HOUR_SECONDS = 3600;
const LONGEST_DAY_MS = 25 * HOUR_SECONDS * 1000; // the day the clocks go back, so this far is always tomorrow

export interface DaySeconds {
  /** Local day, YYYY-MM-DD. */
  day: string;
  seconds: Record<Skill, number>;
}

export interface LedgerSummary {
  /** Only days with time on them, oldest first. */
  days: DaySeconds[];
  totalSeconds: number;
}

/**
 * The first millisecond of the local day after the one `from` is in. It searches for the point where
 * the day key changes, so days of 23 or 25 hours need no special case.
 */
function nextMidnight(from: number, clock: Clock): number {
  const today = clock.localDay(new Date(from)).key;
  let before = from;
  let after = from + LONGEST_DAY_MS;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (clock.localDay(new Date(middle)).key === today) before = middle;
    else after = middle;
  }
  return after;
}

const noTime = (): Record<Skill, number> => ({
  srs: 0,
  grammar: 0,
  input: 0,
  speaking: 0,
  writing: 0,
  gate: 0,
  mensch: 0,
});

export function summarise(entries: readonly LedgerEntry[], clock: Clock, sublevelId: string): LedgerSummary {
  // Added up in whole milliseconds: fractions of a second would drift, and the gate compares exactly.
  const days = new Map<string, Record<Skill, number>>();
  let totalMs = 0;
  for (const entry of entries) {
    if (entry.sublevelId !== sublevelId) continue;
    let from = Date.parse(entry.startedAt);
    const end = from + Math.round(entry.seconds * 1000);
    // A damaged row counts for nothing. A negative length never enters the loop below, so it cannot
    // take time away; an endless one would never leave it.
    if (!Number.isFinite(end)) continue;
    while (from < end) {
      const to = Math.min(end, nextMidnight(from, clock));
      const day = clock.localDay(new Date(from)).key;
      const skills = days.get(day) ?? noTime();
      skills[entry.skill] += to - from;
      days.set(day, skills);
      totalMs += to - from;
      from = to;
    }
  }
  return {
    days: [...days.keys()].sort().map((day) => {
      const seconds = days.get(day)!;
      for (const skill of Object.keys(seconds) as Skill[]) seconds[skill] /= 1000;
      return { day, seconds };
    }),
    totalSeconds: totalMs / 1000,
  };
}

/** "42 of 100 hours": only full hours count, so the bar never claims time that was not spent. */
export function hoursLabel(totalSeconds: number, budgetHours: number): string {
  return `${Math.floor(totalSeconds / HOUR_SECONDS)} of ${budgetHours} hours`;
}

export function gateUnlocked(totalSeconds: number, budgetHours: number): boolean {
  // Multiplied out instead of divided, so exactly 90% is not lost to rounding. A missing budget must
  // not open the gate: 0 seconds would be 90% of 0 hours.
  return budgetHours > 0 && totalSeconds * 100 >= budgetHours * HOUR_SECONDS * GATE_UNLOCK_PERCENT;
}

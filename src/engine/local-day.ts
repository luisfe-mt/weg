// Days where the learner is, for every engine module that needs to know where one ends.
import type { Clock } from "../ports/clock.ts";

const LONGEST_DAY_MS = 25 * 60 * 60 * 1000; // the day the clocks go back, so this far is always tomorrow

/**
 * The first millisecond of the local day after the one `from` is in. It searches for the point where
 * the day key changes, so days of 23 or 25 hours need no special case.
 */
export function nextMidnight(from: number, clock: Clock): number {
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

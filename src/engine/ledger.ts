// Time on task: what a block of a session adds to the ledger, how much was done per skill and day,
// and whether that unlocks the gate. Entries are only ever added (LedgerStore has no update or
// delete); nothing here saves them.
import type { Attempt } from "../ports/attempt-store";
import type { Clock, IsoTime } from "../ports/clock";
import type { LedgerEntry, NewLedgerEntry, Skill } from "../ports/ledger-store";
import type { BlockKind } from "../ports/session";
import { nextMidnight } from "./local-day";

/** North star section 6, module 6: the gate unlocks when the sublevel's hours are 90% done. */
export const GATE_UNLOCK_PERCENT = 90;

const HOUR_SECONDS = 3600;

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

const noTime = (): Record<Skill, number> => ({
  srs: 0,
  grammar: 0,
  input: 0,
  speaking: 0,
  writing: 0,
  gate: 0,
  mensch: 0,
});

const daysAfter = (day: string, count: number) =>
  new Date(Date.parse(day) + count * 24 * HOUR_SECONDS * 1000).toISOString().slice(0, 10);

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
    // The stored day, not the day of `from` here: a flight must not move past time. What lies past
    // a midnight counts on the days after it.
    for (let later = 0; from < end; later++) {
      const to = Math.min(end, nextMidnight(from, clock));
      const day = daysAfter(entry.day, later);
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

const BLOCK_SKILLS: Record<BlockKind, Skill> = {
  srs: "srs",
  grammar: "grammar",
  input: "input",
  speak: "speaking",
  write: "writing",
};

/**
 * A block counts for at most this many times its planned minutes on one day, so that a laptop left
 * asleep on it does not fill the hours that unlock the gate.
 */
const MAX_BLOCK_TIME_FACTOR = 2;

export interface BlockTime {
  kind: BlockKind;
  sublevelId: string;
  /** From when to when the block was on screen and not paused, oldest first. */
  stretches: readonly { from: IsoTime; to: IsoTime }[];
  /** The block did nothing but say that it needs a connection. */
  needsConnection: boolean;
  /** Stored attempts, read after the block was closed. Only the write block looks at them. */
  attempts: readonly Pick<Attempt, "at" | "kind" | "sublevelId">[];
  /** The block's minutes in today's plan. */
  plannedMinutes: number;
  /** The ledger as stored, to see what this block already counted today. */
  ledger: readonly LedgerEntry[];
}

/**
 * The entry for one visit to a block: the time really spent, never the planned minutes, up to the
 * day's limit for the block. undefined when nothing counts, also once the limit is reached: then
 * there is nothing to append. Writing counts only if something written was saved since the block
 * opened.
 */
export function blockEntry(block: BlockTime, clock: Clock): NewLedgerEntry | undefined {
  const { kind, sublevelId, stretches, plannedMinutes, ledger } = block;
  // A moment under a second says nothing about the day the visit was on: the computer's date may
  // have been corrected right after the block opened.
  const real = stretches.find((s) => Date.parse(s.to) - Date.parse(s.from) >= 1000);
  const openedAt = (real ?? stretches[0])?.from;
  if (openedAt === undefined || block.needsConnection) return undefined;
  const wrote = block.attempts.some((a) => a.kind === "writing" && a.sublevelId === sublevelId && a.at >= openedAt);
  if (kind === "write" && !wrote) return undefined;
  // A clock set back while the block was open must not take time from the other stretches.
  const ms = stretches.reduce((sum, { from, to }) => sum + Math.max(0, Date.parse(to) - Date.parse(from)), 0);
  const skill = BLOCK_SKILLS[kind];
  const day = clock.localDay(new Date(openedAt)).key;
  const booked = ledger
    .filter((e) => e.skill === skill && e.sublevelId === sublevelId)
    .filter((e) => e.day === day)
    .reduce((sum, e) => sum + e.seconds, 0);
  const seconds = Math.min(Math.round(ms / 1000), MAX_BLOCK_TIME_FACTOR * plannedMinutes * 60 - booked);
  return seconds > 0 ? { startedAt: openedAt, seconds, sublevelId, skill } : undefined;
}

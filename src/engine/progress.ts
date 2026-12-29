// What the Progress screen counts (north star, section 5): hours per skill per week, and what went
// wrong this week. Only what the ledger and the error log hold: no finer pattern is made up.
import type { Clock } from "../ports/clock";
import type { ErrorEntry, ErrorTag } from "../ports/error-log";
import type { LedgerEntry, Skill } from "../ports/ledger-store";
import { summarise } from "./ledger";

const DAY_MS = 24 * 60 * 60 * 1000;

export const MAX_PATTERNS = 5;

/** Monday of the week a day key is in. Keys are dates, so reading them as UTC is exact. */
function mondayOf(day: string): string {
  const date = Date.parse(day);
  return new Date(date - ((new Date(date).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

export interface Week {
  /** Day key of the week's Monday. Weeks run Monday to Sunday. */
  monday: string;
  seconds: Record<Skill, number>;
}

/** Time of all sublevels per week and skill, newest first. Weeks without time are left out. */
export function weeklyTime(ledger: readonly LedgerEntry[], clock: Clock): Week[] {
  const weeks = new Map<string, Record<Skill, number>>();
  // The ledger's own summing, so that the day is the stored one and damaged rows count for nothing.
  for (const sublevelId of new Set(ledger.map((entry) => entry.sublevelId))) {
    for (const { day, seconds } of summarise(ledger, clock, sublevelId).days) {
      const monday = mondayOf(day);
      const sum = weeks.get(monday);
      if (!sum) weeks.set(monday, { ...seconds });
      else for (const skill of Object.keys(sum) as Skill[]) sum[skill] += seconds[skill];
    }
  }
  return [...weeks]
    .map(([monday, seconds]) => ({ monday, seconds }))
    .sort((a, b) => b.monday.localeCompare(a.monday));
}

export function thisMonday(clock: Clock): string {
  return mondayOf(clock.localDay().key);
}

/** What a pattern is about: a grammar point where the entry names one, else its kind of mistake. */
export type PatternSubject =
  | { kind: "grammar"; grammarPointId: string }
  | { kind: "tag"; tag: Exclude<ErrorTag, "style"> }
  | { kind: "forgotten-word" };

export interface ErrorPattern {
  subject: PatternSubject;
  count: number;
  /** How many of `count` have no agreed fix: both checks saw a mistake there. */
  unconfirmed: number;
}

function subjectsOf(entry: ErrorEntry): PatternSubject[] {
  if (entry.grammarPointId !== undefined) return [{ kind: "grammar", grammarPointId: entry.grammarPointId }];
  // A forgotten card is the only entry without a kind.
  if (entry.tags.length === 0) return entry.source === "srs" ? [{ kind: "forgotten-word" }] : [];
  // "style" is acceptable German, never an error.
  return entry.tags.flatMap((tag): PatternSubject[] => (tag === "style" ? [] : [{ kind: "tag", tag }]));
}

/**
 * The most frequent patterns of the current week. Unconfirmed entries count, as a mistake was seen.
 * No wrong or right form is passed on, so none can be shown as confirmed.
 */
export function weeklyPatterns(errors: readonly ErrorEntry[], clock: Clock): ErrorPattern[] {
  const monday = thisMonday(clock);
  const patterns = new Map<string, ErrorPattern>();
  for (const entry of errors) {
    const at = new Date(entry.at);
    if (Number.isNaN(at.getTime()) || mondayOf(clock.localDay(at).key) !== monday) continue;
    for (const subject of subjectsOf(entry)) {
      const key = JSON.stringify(subject);
      const pattern = patterns.get(key) ?? { subject, count: 0, unconfirmed: 0 };
      pattern.count += 1;
      if (entry.unconfirmed) pattern.unconfirmed += 1;
      patterns.set(key, pattern);
    }
  }
  return [...patterns]
    .sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b))
    .slice(0, MAX_PATTERNS)
    .map(([, pattern]) => pattern);
}

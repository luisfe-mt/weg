// North star section 4: failing a gate opens a targeted remedial week built from the error log, then
// a retake. What failed is the gate engine's answer (./gate); this only turns it into five sessions.
import type { Sublevel } from "../content/types";
import type { Clock, IsoTime } from "../ports/clock";
import type { ErrorEntry, ErrorTag } from "../ports/error-log";
import type { LedgerEntry } from "../ports/ledger-store";
import { gateState, type GateResult } from "./gate";
import { MIN_GRAMMAR_SECONDS } from "./lesson";

export const REMEDIAL_SESSIONS = 5;
const LOG_DAYS = 28;
const MAX_TAGS = 3;
const MAX_CARDS = 30;

export interface FailedSitting {
  sublevelId: string;
  at: IsoTime;
  /** What `scoreGate` returned for it. */
  result: Pick<GateResult, "status" | "errorTags" | "skills">;
}

export interface RemedialPlan {
  sublevelId: string;
  /** 1 to 5: the remedial session of today. */
  session: number;
  /** Most frequent first. Empty when neither the gate nor the log names one. */
  tags: ErrorTag[];
  /** One for each session in turn. */
  grammarPointIds: string[];
  /** Vocabulary items forgotten in the last four weeks, most often first. */
  cardItemIds: string[];
  writeTaskIds: string[];
  /** The skills that were under the gate's minimum. */
  failedSkills: GateResult["skills"][number]["skill"][];
}

export interface RemedialState {
  sessionsDone: number;
  retakeOpen: boolean;
  /** Absent once the five sessions are done. */
  plan?: RemedialPlan;
}

export interface RemedialInput {
  sublevel: Sublevel;
  /** The latest sitting of this sublevel's gate, if there is one. */
  latest: FailedSitting | undefined;
  errors: readonly ErrorEntry[];
  ledger: readonly LedgerEntry[];
  clock: Clock;
}

/** How often each value occurs, most often first; equal ones keep the order they came in. */
function ranked<T>(values: readonly T[]): [T, number][] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/**
 * Sessions done since the day of the sitting, today left out so the count holds all day. As for a
 * lesson, a day counts once its grammar time, with what earlier days left over, reaches the minimum.
 */
function sessionsSince(sublevelId: string, ledger: readonly LedgerEntry[], failDay: string, today: string): number {
  const days = new Map<string, number>();
  for (const { day, skill, seconds, sublevelId: id } of ledger) {
    if (id === sublevelId && skill === "grammar" && day > failDay && day < today) {
      days.set(day, (days.get(day) ?? 0) + seconds);
    }
  }
  let sessions = 0;
  let carried = 0;
  for (const day of [...days.keys()].sort()) {
    carried += days.get(day)!;
    if (carried >= MIN_GRAMMAR_SECONDS) {
      sessions++;
      carried = 0;
    }
  }
  return sessions;
}

/** Points that teach one of the tags; those the learner's mistakes name come first. */
function choosePoints(sublevel: Sublevel, tags: readonly ErrorTag[], errors: readonly ErrorEntry[]): string[] {
  const logged = new Map(ranked(errors.flatMap((e) => e.grammarPointId ?? [])));
  const points = [...sublevel.grammar].sort((a, b) => a.order - b.order);
  /** The place of the point's most frequent tag; tags.length when it has none of them. */
  const place = (point: (typeof points)[number]) => {
    const places = (point.errorTags ?? []).map((tag) => tags.indexOf(tag)).filter((i) => i >= 0);
    return places.length ? Math.min(...places) : tags.length;
  };
  const chosen = points
    .filter((point) => logged.has(point.id) || place(point) < tags.length)
    .sort((a, b) => (logged.get(b.id) ?? 0) - (logged.get(a.id) ?? 0) || place(a) - place(b))
    .slice(0, REMEDIAL_SESSIONS);
  if (chosen.length) return chosen.map((point) => point.id);
  // Nothing points anywhere (a fail in reading alone, say): five points spread over the sublevel.
  const count = Math.min(REMEDIAL_SESSIONS, points.length);
  return Array.from({ length: count }, (_, i) => points[Math.floor((i * points.length) / count)]!.id);
}

/** undefined when the latest sitting of this gate is not a fail: then there is no remedial week. */
export function remedialState(input: RemedialInput): RemedialState | undefined {
  const { sublevel, latest, errors, ledger, clock } = input;
  if (!latest || latest.sublevelId !== sublevel.id || latest.result.status !== "fail") return undefined;
  const failedAt = new Date(latest.at);
  const sessionsDone = sessionsSince(sublevel.id, ledger, clock.localDay(failedAt).key, clock.localDay().key);
  if (sessionsDone >= REMEDIAL_SESSIONS) {
    return { sessionsDone, retakeOpen: gateState(sublevel, ledger, clock).open };
  }

  // The four weeks up to the sitting, so that the week's own mistakes do not reshuffle it.
  const since = failedAt.getTime() - LOG_DAYS * 24 * 60 * 60 * 1000;
  const recent = errors.filter((e) => Date.parse(e.at) >= since && Date.parse(e.at) <= failedAt.getTime());

  const gateTags = latest.result.errorTags;
  const counts = new Map(ranked(recent.flatMap((e) => e.tags)));
  const tags = [...new Set([...gateTags, ...counts.keys()])]
    .filter((tag) => tag !== "style")
    .sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
    .slice(0, MAX_TAGS);
  const grammarPointIds = choosePoints(sublevel, tags, recent);

  const words = new Set(sublevel.vocabulary.map((item) => item.id));
  const lapsed = recent.flatMap((e) => (e.source === "srs" && e.itemId && words.has(e.itemId) ? [e.itemId] : []));
  const writeTaskIds = (sublevel.writeTasks ?? [])
    .filter((task) => task.grammar.some((id) => grammarPointIds.includes(id)))
    .map((task) => task.id);

  return {
    sessionsDone,
    retakeOpen: false,
    plan: {
      sublevelId: sublevel.id,
      session: sessionsDone + 1,
      tags,
      grammarPointIds,
      cardItemIds: ranked(lapsed).slice(0, MAX_CARDS).map(([id]) => id),
      writeTaskIds,
      failedSkills: latest.result.skills.filter((s) => !s.met).map((s) => s.skill),
    },
  };
}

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

export interface Sitting {
  sublevelId: string;
  at: IsoTime;
  /** What `scoreGate` returned for it. */
  result: Pick<GateResult, "status" | "errorTags" | "skills">;
}

export interface RemedialPlan {
  sublevelId: string;
  /** 1 to 5: the remedial session of today. */
  session: number;
  /** The gate's own, all of them, then the log's up to three in all. Empty when neither names one. */
  tags: ErrorTag[];
  /** Those of `tags` that no chosen point practises: not to be named as this week's work. */
  unpractisedTags: ErrorTag[];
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
  /** Every sitting of this sublevel's gate, in any order. */
  sittings: readonly Sitting[];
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
function sessionsSince(
  sublevelId: string,
  ledger: readonly LedgerEntry[],
  failedAt: Date,
  clock: Clock,
): number {
  const failDay = clock.localDay(failedAt).key;
  const today = clock.localDay().key;
  const days = new Map<string, number>();
  for (const { day, startedAt, skill, seconds, sublevelId: id } of ledger) {
    // After a flight a later day key can belong to time spent before the sitting.
    const after = day > failDay && Date.parse(startedAt) > failedAt.getTime();
    if (id === sublevelId && skill === "grammar" && after && day < today) {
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

/**
 * Points the learner's mistakes name come first. Then each tag in turn gets a point that teaches it,
 * so that no tag is crowded out by the others.
 */
function choosePoints(sublevel: Sublevel, tags: readonly ErrorTag[], errors: readonly ErrorEntry[]): string[] {
  const logged = new Map(ranked(errors.flatMap((e) => e.grammarPointId ?? [])));
  const points = [...sublevel.grammar].sort((a, b) => a.order - b.order);
  const chosen = new Set(
    points
      .filter((point) => logged.has(point.id))
      .sort((a, b) => logged.get(b.id)! - logged.get(a.id)!)
      .slice(0, REMEDIAL_SESSIONS),
  );
  let added = true;
  while (added) {
    added = false;
    for (const tag of tags) {
      if (chosen.size >= REMEDIAL_SESSIONS) break;
      const next = points.find((point) => !chosen.has(point) && point.errorTags?.includes(tag));
      if (next) {
        chosen.add(next);
        added = true;
      }
    }
  }
  if (chosen.size) return [...chosen].map((point) => point.id);
  // Nothing points anywhere (a fail in reading alone, say): five points spread over the sublevel.
  const count = Math.min(REMEDIAL_SESSIONS, points.length);
  return Array.from({ length: count }, (_, i) => points[Math.floor((i * points.length) / count)]!.id);
}

/**
 * undefined unless the latest decided sitting of this gate is a fail: then there is no remedial week.
 * A sitting that still needs review decides nothing, so it leaves a running week as it was.
 */
export function remedialState(input: RemedialInput): RemedialState | undefined {
  const { sublevel, sittings, errors, ledger, clock } = input;
  const [latest] = sittings
    .filter((s) => s.sublevelId === sublevel.id && s.result.status !== "needs-review")
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (latest?.result.status !== "fail") return undefined;
  const failedAt = new Date(latest.at);
  const sessionsDone = sessionsSince(sublevel.id, ledger, failedAt, clock);
  if (sessionsDone >= REMEDIAL_SESSIONS) {
    return { sessionsDone, retakeOpen: gateState(sublevel, ledger, clock).open };
  }

  // The four weeks up to the sitting, so that the week's own mistakes do not reshuffle it.
  const since = failedAt.getTime() - LOG_DAYS * 24 * 60 * 60 * 1000;
  const recent = errors.filter((e) => Date.parse(e.at) >= since && Date.parse(e.at) <= failedAt.getTime());

  const gateTags = latest.result.errorTags;
  const counts = new Map(ranked(recent.flatMap((e) => e.tags)));
  const fromGate = [...gateTags].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
  const fromLog = [...counts.keys()].filter((tag) => tag !== "style" && !gateTags.includes(tag));
  const tags = [...fromGate, ...fromLog.slice(0, Math.max(0, MAX_TAGS - fromGate.length))];
  const grammarPointIds = choosePoints(sublevel, tags, recent);

  // Words of earlier sublevels too: their cards are still reviewed.
  const lapsed = recent.flatMap((e) => (e.source === "srs" && e.itemId ? [e.itemId] : []));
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
      unpractisedTags: tags.filter(
        (tag) => !sublevel.grammar.some((p) => grammarPointIds.includes(p.id) && p.errorTags?.includes(tag)),
      ),
      grammarPointIds,
      cardItemIds: ranked(lapsed).slice(0, MAX_CARDS).map(([id]) => id),
      writeTaskIds,
      failedSkills: latest.result.skills.filter((s) => !s.met).map((s) => s.skill),
    },
  };
}

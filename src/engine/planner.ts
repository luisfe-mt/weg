// Today's session (north star sections 5 and 6): the blocks with their minutes, the theme and the
// write task. The learner chooses nothing. The grammar point itself is picked by ./drills.
import type { Sublevel, WriteTask } from "../content/types";
import type { Clock } from "../ports/clock";
import type { Attempt } from "../ports/attempt-store";
import type { LedgerEntry } from "../ports/ledger-store";
import type { BlockKind, SessionPlan, SessionProgress } from "../ports/session";
import { grammarForLesson } from "./drills";
import type { RemedialPlan } from "./remedial";

/** Minutes of each block in a session of 75, inside the ranges of north star section 6. */
const SHARES: Record<BlockKind, number> = { srs: 17, grammar: 12, input: 25, speak: 11, write: 10 };
const ORDER: readonly BlockKind[] = ["srs", "grammar", "input", "speak", "write"];

const DEFAULT_MINUTES = 75;
const MIN_MINUTES = 45;
const MAX_MINUTES = 120;

/** North star section 6, module 5 asks for 3 to 5 writing days a week; this gives 4. */
const WRITE_DAYS_PER_WEEK = 4;
/** A task among this many last written is not repeated just because its theme is today's. */
const RECENT_WRITES = 4;

export interface PlanInput {
  sublevel: Sublevel;
  /**
   * 1 for the first lesson of the sublevel; ./lesson works it out. It must stay the same for the
   * whole day.
   */
  lessonIndex: number;
  /** The learner's setting; kept between 45 and 120. */
  dailyMinutes: number;
  clock: Clock;
  /** From `remedialState`: set during the remedial week after a failed gate. */
  remedial?: RemedialPlan;
  history: {
    /** The whole ledger, all sublevels: it says on which days the learner wrote. */
    ledger: readonly LedgerEntry[];
    /** This sublevel's writings: `attempts.list({ sublevelId, kind: "writing" })`. */
    written: readonly Pick<Attempt, "taskId" | "at">[];
    /** Where a session stopped. Ignored when it is from another day. */
    progress?: SessionProgress;
  };
}

/** A plan of a remedial week also says so, for Today to name it, and what the session is about. */
export type TodayPlan = SessionPlan & {
  remedial?: Pick<
    RemedialPlan,
    "session" | "tags" | "unpractisedTags" | "cardItemIds" | "failedSkills"
  > & { grammarPointId: string | undefined };
};

/** The grammar ids introduced once `lessons` lessons are done, at one point a lesson. */
export function grammarIntroducedBy(sublevel: Sublevel, lessons: number): string[] {
  const ids: string[] = [];
  while (ids.length < lessons) {
    const point = grammarForLesson(sublevel, ids);
    if (!point) break;
    ids.push(point.id);
  }
  return ids;
}

/**
 * Whether fewer than 4 of the 6 days before today had writing: with today, that is one week.
 * Today's own writing is left out, so the plan stays the same after the write block is done.
 */
function isWriteDay(ledger: readonly LedgerEntry[], today: string): boolean {
  // Day keys are calendar dates, so counting back in UTC is exact, and keys sort by date.
  const weekStart = new Date(Date.parse(today) - 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const days = new Set(
    ledger
      .filter((entry) => entry.skill === "writing")
      .map((entry) => entry.day)
      .filter((day) => day >= weekStart && day < today),
  );
  return days.size < WRITE_DAYS_PER_WEEK;
}

/**
 * The tasks written before today, oldest first, each once per day. Today is left out so that the
 * plan stays the same after the write block; ids the sublevel no longer has are dropped.
 */
function usedTasks({ sublevel, clock, history }: PlanInput, today: string): string[] {
  const known = new Set(sublevel.writeTasks?.map((task) => task.id));
  const used = new Map<string, string>(); // day and task to task
  for (const { taskId, at } of [...history.written].sort((a, b) => a.at.localeCompare(b.at))) {
    const day = clock.localDay(new Date(at)).key;
    if (day < today && known.has(taskId)) used.set(`${day} ${taskId}`, taskId);
  }
  return [...used.values()];
}

/**
 * The task for today's write block. An unused ready task comes first, the one on the theme
 * nearest to today's in rotation order. When all are used: today's theme if it was not among the
 * last few, else the one written longest ago. A task is ready when its grammar has been taught.
 */
function pickWriteTask(input: PlanInput, today: string): WriteTask | undefined {
  const { sublevel, lessonIndex } = input;
  const introduced = new Set(grammarIntroducedBy(sublevel, lessonIndex));
  const taughtHere = new Set(sublevel.grammar.map((point) => point.id));
  // Grammar from an earlier sublevel is not in this file: the learner is past it.
  const ready = (sublevel.writeTasks ?? []).filter((task) =>
    task.grammar.every((id) => !taughtHere.has(id) || introduced.has(id)),
  );

  const themes = sublevel.themes.map((theme) => theme.id);
  /** 0 for today's theme, 1 for the next one in the rotation, and so on. */
  const away = (task: WriteTask) =>
    (themes.indexOf(task.theme) - ((lessonIndex - 1) % themes.length) + themes.length) % themes.length;

  const used = usedTasks(input, today);
  const [first] = ready.sort(
    (x, y) => used.lastIndexOf(x.id) - used.lastIndexOf(y.id) || away(x) - away(y),
  );
  if (!first || !used.includes(first.id)) return first;
  const recent = used.slice(-RECENT_WRITES);
  return ready.find((task) => away(task) === 0 && !recent.includes(task.id)) ?? first;
}

/** The remedial task written longest ago, one never written first. */
function pickRemedialTask(input: PlanInput, remedial: RemedialPlan, today: string): WriteTask | undefined {
  const used = usedTasks(input, today);
  return (input.sublevel.writeTasks ?? [])
    .filter((task) => remedial.writeTaskIds.includes(task.id))
    .sort((a, b) => used.lastIndexOf(a.id) - used.lastIndexOf(b.id))[0];
}

/** Splits whole minutes in proportion to the shares, so that they add up exactly. */
function split(total: number, kinds: readonly BlockKind[]): number[] {
  const sum = kinds.reduce((all, kind) => all + SHARES[kind], 0);
  const minutes = kinds.map((kind) => Math.floor((total * SHARES[kind]) / sum));
  const left = total - minutes.reduce((all, m) => all + m, 0);
  // The minutes lost to rounding down go to the blocks that lost the most.
  const rest = (i: number) => (total * SHARES[kinds[i]!]) % sum;
  for (const i of [...kinds.keys()].sort((a, b) => rest(b) - rest(a)).slice(0, left)) minutes[i]! += 1;
  return minutes;
}

/** The same day and history always give the same plan. */
export function planSession(input: PlanInput): TodayPlan {
  const { sublevel, lessonIndex, dailyMinutes, clock, history } = input;
  if (!Number.isInteger(lessonIndex) || lessonIndex < 1) {
    throw new RangeError(`lessonIndex must be a whole number from 1, not ${lessonIndex}`);
  }
  const day = clock.localDay().key;
  const remedial = input.remedial?.sublevelId === sublevel.id ? input.remedial : undefined;
  // Writing that failed at the gate is practised in every remedial session.
  const writes = remedial?.failedSkills.includes("writing") || isWriteDay(history.ledger, day);
  const task = writes
    ? ((remedial && pickRemedialTask(input, remedial, day)) ?? pickWriteTask(input, day))
    : undefined;

  // Without a write block the others share its time, so the session still lasts as long as set.
  const kinds = ORDER.filter((kind) => kind !== "write" || task);
  const wanted = Number.isFinite(dailyMinutes) ? Math.round(dailyMinutes) : DEFAULT_MINUTES;
  const minutes = split(Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, wanted)), kinds);
  const finished = history.progress?.day === day ? history.progress.blockIndex : 0;

  return {
    day,
    sublevelId: sublevel.id,
    lessonIndex,
    themeId: sublevel.themes[(lessonIndex - 1) % sublevel.themes.length]!.id,
    ...(task && { writeTaskId: task.id }),
    ...(remedial && {
      remedial: {
        session: remedial.session,
        tags: remedial.tags,
        unpractisedTags: remedial.unpractisedTags,
        failedSkills: remedial.failedSkills,
        cardItemIds: remedial.cardItemIds,
        grammarPointId: remedial.grammarPointIds[(remedial.session - 1) % remedial.grammarPointIds.length],
      },
    }),
    blocks: kinds.map((kind, i) => ({ kind, minutes: minutes[i]!, done: i < finished })),
  };
}

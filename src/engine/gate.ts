// North star section 6, module 6, and hard rule 4: code, not the Examiner, decides whether a gate is
// passed. A result is a practice score; nothing here names a level.
import type { GateTask, GateTest, Rubric, Sublevel } from "../content/types";
import type { ExaminerOutput, TranscriptConfidence } from "../ports/ai-gateway";
import type { Clock, IsoTime } from "../ports/clock";
import type { ErrorTag } from "../ports/error-log";
import type { LedgerEntry } from "../ports/ledger-store";
import { GATE_UNLOCK_PERCENT, gateUnlocked, summarise } from "./ledger";
import { normaliseAnswer } from "./normalise";

export interface GateState {
  open: boolean;
  totalSeconds: number;
  requiredSeconds: number;
}

// The share is the constant in ledger.ts, not the file's `unlockAtHoursFraction`: the north star
// states the number. A test holds every file to it. There is no argument that opens a locked gate.
export function gateState(sublevel: Sublevel, ledger: readonly LedgerEntry[], clock: Clock): GateState {
  const { totalSeconds } = summarise(ledger, clock, sublevel.id);
  return {
    open: gateUnlocked(totalSeconds, sublevel.hoursBudget),
    totalSeconds,
    requiredSeconds: (sublevel.hoursBudget * 3600 * GATE_UNLOCK_PERCENT) / 100,
  };
}

export interface TimedTask {
  task: GateTask;
  limitSeconds: number;
}

/** The tasks in the order of the spec. */
export function gateTasks(gate: GateTest): TimedTask[] {
  return gate.tasks.map((task) => ({ task, limitSeconds: Math.round(task.minutes * 60) }));
}

/** The first task not yet done, so none is jumped over. undefined once all are done. */
export function nextTask(gate: GateTest, doneTaskIds: readonly string[]): TimedTask | undefined {
  return gateTasks(gate).find(({ task }) => !doneTaskIds.includes(task.id));
}

/** Small corrections of the computer's clock are not the learner winding it back. */
const CLOCK_SLACK_MS = 5000;

/**
 * `seenAt` is the last time the task was seen running. A clock before that, or before the start, was
 * set back: the task is over, as the time used cannot be known any more.
 */
export function secondsLeft(
  task: Pick<GateTask, "minutes">,
  startedAt: IsoTime,
  clock: Clock,
  seenAt: IsoTime = startedAt,
): number {
  const limit = Math.round(task.minutes * 60);
  const now = clock.now().getTime();
  if (now < Math.max(Date.parse(startedAt), Date.parse(seenAt)) - CLOCK_SLACK_MS) return 0;
  const left = Math.ceil(limit - (now - Date.parse(startedAt)) / 1000);
  return Number.isFinite(left) ? Math.min(limit, Math.max(0, left)) : 0;
}

/**
 * Whether the whole gate may be sat anew: only when a technical failure left a task that was handed
 * in with nothing. A sitting that merely went badly is never started again.
 */
export function maySitAgain(
  gate: GateTest,
  tasks: Readonly<
    Record<string, { handedInAt?: IsoTime; technicalFailure?: boolean; recordings?: readonly unknown[]; plays?: number }>
  >,
): boolean {
  return gate.tasks.some(({ id, skill }) => {
    const run = tasks[id];
    if (!run?.handedInAt || !run.technicalFailure) return false;
    if (skill === "speaking") return !run.recordings?.length;
    return skill === "listening" && !run.plays;
  });
}

/**
 * What one task produced: the Examiner's reply, or the learner's answer per item id. A speaking
 * task also says how sure the recogniser was of what the Examiner read; left out, it is unknown.
 */
export type TaskAnswers =
  | { examiner: ExaminerOutput; transcript?: TranscriptConfidence }
  | { keyed: Readonly<Record<string, string>> };

export interface ReviewReason {
  taskId: string;
  reason: "low-confidence" | "missing-score" | "invalid-score";
  criterionId?: string;
}

export interface GateResult {
  label: "practice score";
  /** `needs-review`: a person has to look before this counts. It is not a pass. */
  status: "pass" | "fail" | "needs-review";
  /** Percentages are cut off after one decimal, never rounded up. */
  totalPercent: number;
  skills: { skill: GateTask["skill"]; percent: number; met: boolean }[];
  tasks: {
    taskId: string;
    skill: GateTask["skill"];
    percent: number;
    /** Speaking and writing only. A criterion without a usable band is left out. */
    criteria: { id: string; band: number }[];
  }[];
  reviewReasons: ReviewReason[];
  /** After a fail only: what the remedial week works on. */
  errorTags: ErrorTag[];
}

// Exam criteria that are about language, and the error-log tags they stand for. The others (task,
// fluency, structure) have no tag.
const CRITERION_TAGS: Record<string, readonly ErrorTag[]> = {
  grammar: ["case", "gender", "word-order", "verb-form"],
  vocabulary: ["lexical"],
  "vocabulary-register": ["lexical"],
  "vocabulary-spelling": ["lexical", "spelling"],
};

// Scores are exact fractions of whole numbers. With floating point a result on the pass limit can
// land a hair under or over it.
interface Fraction {
  num: bigint;
  den: bigint;
}

const fraction = (num: number, den: number): Fraction => ({ num: BigInt(num), den: BigInt(den) });
const ZERO = fraction(0, 1);

const add = (a: Fraction, b: Fraction): Fraction => ({ num: a.num * b.den + b.num * a.den, den: a.den * b.den });

/** The share of the points won, each task weighted by its points. */
function share(tasks: readonly { points: number; score: Fraction }[]): Fraction {
  const points = tasks.reduce((sum, t) => sum + t.points, 0);
  const won = tasks.reduce((sum, t) => add(sum, { num: t.score.num * BigInt(t.points), den: t.score.den }), ZERO);
  return { num: won.num, den: won.den * BigInt(points) };
}

const atLeast = (f: Fraction, percent: number) => f.den > 0n && f.num * 100n >= BigInt(percent) * f.den;
const percentOf = (f: Fraction) => (f.den > 0n ? Number((f.num * 1000n) / f.den) / 10 : 0);

interface Scored {
  score: Fraction;
  criteria: { id: string; band: number }[];
  problems: Omit<ReviewReason, "taskId">[];
  tags: ErrorTag[];
}

/** Weighted bands out of the top band. A criterion without a usable band wins nothing. */
function scoreRubric(rubric: Rubric | undefined, output: ExaminerOutput | undefined, heard: boolean): Scored {
  const result: Scored = { score: ZERO, criteria: [], problems: [], tags: [] };
  if (!rubric || !output) {
    result.problems.push({ reason: "missing-score" });
    return result;
  }
  // Anything but a clear "high" is a guess, and so is a score for words that may not have been said.
  if (output.confidence !== "high" || !heard) result.problems.push({ reason: "low-confidence" });
  if (output.criteria.some((given) => !rubric.criteria.some((c) => c.id === given.id))) {
    result.problems.push({ reason: "invalid-score" });
  }
  const top = Math.max(...rubric.bands.map((b) => b.band));
  let won = 0;
  let weights = 0;
  for (const { id, weight } of rubric.criteria) {
    // Weights are decimals such as 0.3; in millionths they are whole numbers.
    const millionths = Math.round(weight * 1e6);
    weights += millionths;
    const given = output.criteria.filter((c) => c.id === id);
    const band = rubric.bands.find((b) => b.band === given[0]?.band);
    if (given.length !== 1 || !band) {
      result.problems.push({ reason: given.length ? "invalid-score" : "missing-score", criterionId: id });
      continue;
    }
    won += millionths * band.band;
    result.criteria.push({ id, band: band.band });
    if (!band.passing) result.tags.push(...(CRITERION_TAGS[id] ?? []));
  }
  result.score = fraction(won, weights * top);
  return result;
}

// Case, a final full stop, "35%" for "35 %" and "8.Oktober" for "8. Oktober" say nothing about whether
// a text was understood. A short answer in other words than the key's counts as wrong: code does not
// guess what was meant.
const comparable = (text: string) =>
  normaliseAnswer(text)
    .toLocaleLowerCase("de")
    .replace(/(\d) %/g, "$1%")
    .replace(/(\d)\. (?=\p{L})/gu, "$1.");

function scoreTask(gate: GateTest, task: GateTask, answers: TaskAnswers | undefined): Scored {
  if (task.skill === "speaking" || task.skill === "writing") {
    const rubric = gate.rubrics.find((r) => r.id === task.rubricId);
    const examined = answers && "examiner" in answers ? answers : undefined;
    // Written answers were typed by the learner: there was nothing to mishear.
    const heard = task.skill === "writing" || examined?.transcript === "sure";
    return scoreRubric(rubric, examined?.examiner, heard);
  }
  // No paper at all means the task was never done, unlike a blank one: that is not for code to score.
  if (!answers || !("keyed" in answers)) {
    return { score: ZERO, criteria: [], problems: [{ reason: "missing-score" }], tags: [] };
  }
  const { keyed } = answers;
  const right = task.items.filter((item) => {
    const given = comparable(keyed[item.id] ?? "");
    return item.answer.some((a) => comparable(a) === given);
  });
  return { score: fraction(right.length, task.items.length), criteria: [], problems: [], tags: [] };
}

export function scoreGate(gate: GateTest, answers: Readonly<Record<string, TaskAnswers>>): GateResult {
  const scored = gate.tasks.map((task) => ({ task, ...scoreTask(gate, task, answers[task.id]) }));
  const points = scored.map(({ task, score }) => ({ skill: task.skill, points: task.points, score }));
  const total = share(points);
  const { minTotalPercent, minPerSkillPercent } = gate.passRule;
  const skills = [...new Set(gate.tasks.map((t) => t.skill))].map((skill) => {
    const own = share(points.filter((p) => p.skill === skill));
    return { skill, percent: percentOf(own), met: atLeast(own, minPerSkillPercent) };
  });
  const reviewReasons = scored.flatMap(({ task, problems }) => problems.map((p) => ({ taskId: task.id, ...p })));
  // A gate with no tasks has nothing to pass.
  const status =
    reviewReasons.length > 0 || gate.tasks.length === 0
      ? "needs-review"
      : atLeast(total, minTotalPercent) && skills.every((s) => s.met)
        ? "pass"
        : "fail";
  return {
    label: "practice score",
    status,
    totalPercent: percentOf(total),
    skills,
    tasks: scored.map(({ task, score, criteria }) => ({
      taskId: task.id,
      skill: task.skill,
      percent: percentOf(score),
      criteria,
    })),
    reviewReasons,
    errorTags: status === "fail" ? [...new Set(scored.flatMap((s) => s.tags))] : [],
  };
}

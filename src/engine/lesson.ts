// What today's lesson is (north star section 3): worked out from what is stored, so that it is the
// same however often the app is opened on one day.
import type { GrammarPoint, Sublevel, SublevelId } from "../content/types";
import type { Attempt } from "../ports/attempt-store";
import type { Clock } from "../ports/clock";
import type { LedgerEntry, Skill } from "../ports/ledger-store";
import type { SessionPlan, SessionProgress } from "../ports/session";
import { grammarForLesson } from "./drills";
import { grammarIntroducedBy, planSession } from "./planner";

/** Where a learner starts until the placement test (#59) says otherwise. */
export const DEFAULT_SUBLEVEL_ID: SublevelId = "A2.2";

/** `storedId` is the `currentSublevelId` setting. */
export function currentSublevel(sublevels: readonly Sublevel[], storedId: string | undefined): Sublevel {
  const id = storedId ?? DEFAULT_SUBLEVEL_ID;
  const sublevel = sublevels.find((s) => s.id === id);
  if (!sublevel) throw new Error(`There is no sublevel "${id}"`);
  return sublevel;
}

/** The skills of the five session blocks: the gate and the human conversation are not lessons. */
const SESSION_SKILLS: ReadonlySet<Skill> = new Set(["srs", "grammar", "input", "speaking", "writing"]);

/**
 * Grammar time on one day that counts as a lesson: less is a look at the block, and the point comes
 * again. Kept well under the shortest block (7 minutes), because the block ends with its drills, and
 * a quick learner who did them all must not get the same point for ever.
 */
export const MIN_GRAMMAR_SECONDS = 3 * 60;

/**
 * 1, plus one for each earlier day on which a lesson of this sublevel was done. A day counts when
 * grammar time reaches the minimum, so that no grammar point is passed over; once every point is
 * taught, any block counts. Today is left out, so the number holds for the whole day.
 *
 * Time short of the minimum is carried to the next day: a quick learner who ends the drills sooner
 * would otherwise get the same point every day.
 */
function lessonIndexOf(sublevel: Sublevel, ledger: readonly LedgerEntry[], clock: Clock): number {
  const today = clock.localDay().key;
  const days = new Map<string, { skills: Set<Skill>; grammarSeconds: number }>();
  for (const entry of ledger) {
    const { day } = entry;
    if (entry.sublevelId !== sublevel.id || day >= today) continue;
    const done = days.get(day) ?? { skills: new Set<Skill>(), grammarSeconds: 0 };
    done.skills.add(entry.skill);
    if (entry.skill === "grammar") done.grammarSeconds += entry.seconds;
    days.set(day, done);
  }
  let lesson = 1;
  let carried = 0;
  for (const day of [...days.keys()].sort()) {
    const { skills, grammarSeconds } = days.get(day)!;
    const allTaught = lesson > sublevel.grammar.length;
    const reviewed = allTaught && [...skills].some((skill) => SESSION_SKILLS.has(skill));
    carried += grammarSeconds;
    if (carried >= MIN_GRAMMAR_SECONDS || reviewed) {
      lesson++;
      carried = 0;
    }
  }
  return lesson;
}

/**
 * A text shorter than this, never checked, does not use up its writing task: a pause saves whatever
 * is in the box.
 */
export const MIN_WRITTEN_WORDS = 10;

export function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export const isWritten = (attempt: Attempt) => attempt.feedback !== null || countWords(attempt.response) >= MIN_WRITTEN_WORDS;

export interface LessonInput {
  /** From `currentSublevel`. */
  sublevel: Sublevel;
  clock: Clock;
  /** The `dailyMinutes` setting. */
  dailyMinutes: number | undefined;
  /** The whole ledger, all sublevels. */
  ledger: readonly LedgerEntry[];
  /** The `sessionProgress` setting. */
  progress?: SessionProgress;
  /** Stored attempts; those of other sublevels and kinds are passed over. */
  attempts: readonly Attempt[];
}

export interface TodaysLesson {
  /** `lessonIndex` is in the plan. It also serves as the seed of today's drills. */
  plan: SessionPlan;
  /** Today's point; undefined when every point of the sublevel is taught. */
  grammar: GrammarPoint | undefined;
  /** The points of this sublevel taught before today, in the order they were taught. */
  introducedIds: string[];
  earlierGrammar: GrammarPoint[];
  /** Where today's session stopped; undefined when none of this sublevel was started today. */
  progress: SessionProgress | undefined;
  /** The lines of the text read earlier today, or none. */
  shadowLines: string[];
}

export function todaysLesson(input: LessonInput): TodaysLesson {
  const { sublevel, clock, ledger, attempts } = input;
  const lessonIndex = lessonIndexOf(sublevel, ledger, clock);
  const stored = input.progress;
  const progress = stored?.day === clock.localDay().key && stored.sublevelId === sublevel.id ? stored : undefined;
  const plan = planSession({
    sublevel,
    lessonIndex,
    // The planner takes its own default for a number it cannot use.
    dailyMinutes: input.dailyMinutes ?? Number.NaN,
    clock,
    history: {
      ledger,
      written: attempts.filter((a) => a.kind === "writing" && a.sublevelId === sublevel.id && isWritten(a)),
      progress,
    },
  });
  const introducedIds = grammarIntroducedBy(sublevel, lessonIndex - 1);
  return {
    plan,
    grammar: grammarForLesson(sublevel, introducedIds),
    introducedIds,
    earlierGrammar: introducedIds.map((id) => sublevel.grammar.find((point) => point.id === id)!),
    progress,
    shadowLines: progress?.shadowLines ?? [],
  };
}

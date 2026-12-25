// North star section 6, module 2: one structure a day, then 8 to 12 production drills,
// interleaved with structures from earlier days.
import type { Drill, ErrorTag, GrammarPoint, Sublevel, SublevelId } from "../content/types";
import type { Clock } from "../ports/clock";
import type { ErrorEntry } from "../ports/error-log";
import { normaliseAnswer } from "./normalise";
import { createRandom } from "./random";

const MAX_DRILLS = 12;
const MAX_EARLIER_DRILLS = 4;

/** A drill that knows its point, so a mistake in an earlier drill is logged against that point. */
export interface PointDrill extends Drill {
  grammarPointId: string;
  sublevelId: SublevelId;
  errorTags: ErrorTag[];
}

/** `near` carries an error only for a missing comma on a punctuation point. */
export type DrillCheck =
  | { verdict: "correct"; preferred: string }
  | { verdict: "near"; preferred: string; error?: ErrorEntry }
  | { verdict: "wrong"; preferred: string; error: ErrorEntry };

/**
 * The first point by `order` that is new and ready; undefined when all are introduced.
 * A prerequisite from an earlier sublevel counts as known: the learner is past it.
 */
export function grammarForLesson(sublevel: Sublevel, introducedIds: readonly string[]): GrammarPoint | undefined {
  const introduced = new Set(introducedIds);
  const taughtHere = new Set(sublevel.grammar.map((point) => point.id));
  return [...sublevel.grammar]
    .sort((a, b) => a.order - b.order)
    .find(
      (point) =>
        !introduced.has(point.id) &&
        (point.prerequisites ?? []).every((id) => !taughtHere.has(id) || introduced.has(id)),
    );
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function drillsOf(point: GrammarPoint): PointDrill[] {
  return (point.drills ?? []).map((drill) => ({
    ...drill,
    grammarPointId: point.id,
    sublevelId: point.sublevel,
    errorTags: point.errorTags ?? [],
  }));
}

/**
 * Today's drills in the order the content gives them, with up to 4 from earlier points between
 * them. It can be shorter than 8 only when there is too little to draw from.
 */
export function drillSet(point: GrammarPoint, earlierPoints: readonly GrammarPoint[], seed: number): PointDrill[] {
  const random = createRandom(seed);
  const today = drillsOf(point).slice(0, MAX_DRILLS);
  const wanted = Math.min(MAX_EARLIER_DRILLS, MAX_DRILLS - today.length);

  // One from each earlier point in turn, so that one point does not supply them all.
  const pools = shuffle(
    earlierPoints.filter((earlier) => earlier.id !== point.id),
    random,
  ).map((earlier) => shuffle(drillsOf(earlier), random));
  const extra: PointDrill[] = [];
  for (let round = 0; pools.some((pool) => round < pool.length); round++) {
    extra.push(...pools.flatMap((pool) => pool.slice(round, round + 1)));
  }
  extra.length = Math.min(extra.length, wanted);

  // Each earlier drill follows a different drill of today's, so no two of them meet.
  const slots = new Set(shuffle([...today.keys()], random).slice(0, extra.length));
  const mixed = today.flatMap((drill, i) => (slots.has(i) ? [drill, ...extra.splice(0, 1)] : [drill]));
  return [...mixed, ...extra];
}

/** What is left when capitals and punctuation are ignored. */
function words(text: string): string {
  return normaliseAnswer(text).toLocaleLowerCase("de").replace(/\p{P}/gu, " ").replace(/\s+/g, " ").trim();
}

/** Each comma as the number of words before it, so that two spellings of a sentence compare. */
function commas(text: string): number[] {
  let count = 0;
  return text
    .split(",")
    .slice(0, -1)
    .map((part) => (count += words(part).split(" ").filter(Boolean).length));
}

/**
 * The commas that must be there. Before "und" and "oder" they are optional between main clauses,
 * but not before "und zwar", which sets off an added explanation.
 */
function requiredCommas(answer: string): number[] {
  const all = words(answer).split(" ");
  return commas(answer).filter((position) => {
    if (all[position] === "und") return all[position + 1] === "zwar";
    return all[position] !== "oder";
  });
}

/** `say` drills are checked like the others: the learner types until there is speech input. */
/**
 * Whether the log already has this mistake from today. A session left in the grammar block starts
 * the same drills again, and one mistake must not be practised as two.
 */
export function isLoggedToday(error: ErrorEntry, log: readonly ErrorEntry[], clock: Clock): boolean {
  const today = clock.localDay().key;
  return log.some(
    (e) =>
      e.source === "drill" &&
      e.grammarPointId === error.grammarPointId &&
      e.right === error.right &&
      clock.localDay(new Date(e.at)).key === today,
  );
}

export function checkDrill(drill: PointDrill, answer: string, clock: Clock): DrillCheck {
  const preferred = drill.answers[0]!; // the schema asks for at least one
  const typed = normaliseAnswer(answer);
  if (drill.answers.some((a) => normaliseAnswer(a) === typed)) return { verdict: "correct", preferred };

  const entry = (tags: ErrorTag[], right: string): ErrorEntry => ({
    at: clock.now().toISOString(),
    source: "drill",
    sublevelId: drill.sublevelId,
    grammarPointId: drill.grammarPointId,
    tags,
    wrong: answer,
    right,
  });
  const wrong: DrillCheck = { verdict: "wrong", preferred, error: entry(drill.errorTags, preferred) };
  // Copying the prompt is not an answer, even where only commas or capitals were to be added.
  if (typed === normaliseAnswer(drill.prompt)) return wrong;

  const typedWords = words(answer);
  const sameWords = drill.answers.filter((a) => words(a) === typedWords);
  const closest = sameWords[0];
  if (typedWords === "" || closest === undefined) return wrong;

  // In a `complete` drill a comma may only separate two gaps.
  if (drill.type !== "complete" && drill.errorTags.includes("punctuation")) {
    const typedCommas = new Set(commas(answer));
    const complete = sameWords.some((a) => requiredCommas(a).every((position) => typedCommas.has(position)));
    if (!complete) return { verdict: "near", preferred, error: entry(["punctuation"], closest) };
  }
  return { verdict: "near", preferred };
}

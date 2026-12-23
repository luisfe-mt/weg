// A `complete` drill has one field per gap, but the engine checks one string. This puts the typed
// gaps together the way the listed answers are written ("Wann, wenn", "stehe … auf"). Whether
// that string is right is still the engine's decision.
import { checkDrill, type DrillCheck, type PointDrill } from "@/engine/drills";
import type { Clock } from "@/ports/clock";

export const GAP = "___";

/** Tried in this order: the space comes last, because the others contain one. */
const SEPARATORS = [", ", " … ", " / ", " "];

function shapeOf(answer: string, gaps: number): { parts: string[]; separator: string } | undefined {
  if (gaps <= 1) return { parts: [answer], separator: "" };
  for (const separator of SEPARATORS) {
    const parts = answer.split(separator);
    if (parts.length === gaps) return { parts, separator };
  }
  return undefined;
}

/**
 * Some gaps are glued to the start of a word ("neu___"). The content lists either the ending
 * ("en") or the whole word ("neuen"). True when only whole words are listed, so the field has to
 * take the place of the word's start too.
 */
export function wantsWholeWord(drill: PointDrill, gap: number, stem: string): boolean {
  const gaps = drill.prompt.split(GAP).length - 1;
  const start = stem.toLocaleLowerCase("de");
  return (
    stem !== "" &&
    drill.answers.every((answer) => shapeOf(answer, gaps)?.parts[gap]?.toLocaleLowerCase("de").startsWith(start))
  );
}

/** `values` has one entry per field; drills that are not `complete` have one. */
export function checkAnswer(drill: PointDrill, values: readonly string[], clock: Clock): DrillCheck {
  const typed = values.map((value) => value.trim());
  const joined = drill.answers.map((answer) => typed.join(shapeOf(answer, typed.length)?.separator ?? " "));
  const checks = [...new Set(joined)].map((answer) => checkDrill(drill, answer, clock));
  return (
    checks.find((c) => c.verdict === "correct") ?? checks.find((c) => c.verdict === "near") ?? checks[0]!
  );
}

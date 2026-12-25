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

/** What the content writes right before and after a gap, without a space: "neu___", "___antworten". */
export function gluedTo(prompt: string, gap: number): { stem: string; tail: string } {
  const parts = prompt.split(GAP);
  return { stem: /\p{L}*$/u.exec(parts[gap] ?? "")![0], tail: /^\p{L}*/u.exec(parts[gap + 1] ?? "")![0] };
}

/**
 * In a gap glued to part of a word, the content lists the ending ("en") or the whole word
 * ("neuen"), and the learner may type either. So each way of reading the field is offered to the
 * engine, what was typed first. `miscased` marks a whole word whose stem has the wrong capital:
 * without the stem that mistake would be lost, so such a reading is at best "near".
 */
function readings(typed: string, stem: string, tail: string): { text: string; miscased: boolean }[] {
  const as = (text: string, miscased = false) => ({ text, miscased });
  const both = [as(typed), as(stem + typed + tail)];
  const lower = (text: string) => text.toLocaleLowerCase("de");
  const isWhole =
    typed.length > stem.length + tail.length && lower(typed).startsWith(lower(stem)) && typed.endsWith(tail);
  // "neuneuen": a stem typed after the stem is a mistake, not a whole word to shorten.
  const doubled = stem !== "" && lower(typed.slice(stem.length)).startsWith(lower(stem));
  if (!isWhole || doubled) return both;
  return [...both, as(typed.slice(stem.length, typed.length - tail.length), !typed.startsWith(stem))];
}

/** `values` has one entry per field; drills that are not `complete` have one. */
export function checkAnswer(drill: PointDrill, values: readonly string[], clock: Clock): DrillCheck {
  const typed = values.map((value) => value.trim());

  // A field with only "?" means "I don't know". The engine would overlook it if another field held
  // the whole answer, so "?" alone is what it is asked about.
  if (typed.some((value) => !/[\p{L}\p{N}]/u.test(value))) {
    const unknown = checkDrill(drill, "?", clock);
    return unknown.verdict === "wrong"
      ? { ...unknown, error: { ...unknown.error, wrong: typed.join(" ") } }
      : unknown;
  }

  let filled = [{ parts: [] as string[], miscased: false }];
  typed.forEach((value, gap) => {
    const { stem, tail } = drill.type === "complete" ? gluedTo(drill.prompt, gap) : { stem: "", tail: "" };
    const options = stem || tail ? readings(value, stem, tail) : [{ text: value, miscased: false }];
    filled = filled.flatMap((before) =>
      options.map(({ text, miscased }) => ({ parts: [...before.parts, text], miscased: before.miscased || miscased })),
    );
  });
  const checks = filled.flatMap(({ parts, miscased }) =>
    drill.answers.map((answer): DrillCheck => {
      const check = checkDrill(drill, parts.join(shapeOf(answer, parts.length)?.separator ?? " "), clock);
      return miscased && check.verdict === "correct" ? { verdict: "near", preferred: check.preferred } : check;
    }),
  );
  return (
    checks.find((c) => c.verdict === "correct") ?? checks.find((c) => c.verdict === "near") ?? checks[0]!
  );
}

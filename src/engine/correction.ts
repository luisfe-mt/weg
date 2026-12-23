// North star section 7: LanguageTool checks every correction, what the two disagree on is shown as
// "unsure", and at most the 3 most important errors are shown, each with the hint before the fix.
import type { CoachOutput, L1 } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { ErrorEntry, ErrorTag } from "../ports/error-log";
import type { GrammarMatch } from "../ports/grammar-check";

const MAX_SHOWN = 3;

type CoachError = CoachOutput["errors"][number];
/** `grammar` is LanguageTool's: its categories do not say whether it is case, gender or word order. */
export type CorrectionTag = Exclude<ErrorTag, "style"> | "grammar";

export interface Correction {
  /** Where the error is in the learner's text, in UTF-16 units (as String.slice counts). */
  offset: number;
  length: number;
  wrong: string;
  tag: CorrectionTag;
  /** `sure` only when LanguageTool's fixes give the same German as the Coach's. */
  status: "sure" | "unsure";
  /** Shown first, so the learner can correct it alone. */
  hint: string;
  /** Absent when LanguageTool offers no replacement; "" means the words must go. */
  right?: string;
  rule: string;
}

export type CorrectionResult =
  | { kind: "no-feedback" }
  | {
      kind: "feedback";
      shown: Correction[];
      /** How many further corrections there are, for "2 more". */
      more: number;
      /** For every sure correction, shown or not: an unsure one must not steer what is practised. */
      log: ErrorEntry[];
    };

// Lower is shown first. The order is how much an error gets in the way of being understood: a wrong
// word changes the meaning, verb position and form carry the sentence, case and gender rarely hide
// it, and spelling and commas almost never do.
const SEVERITY: Record<CorrectionTag, number> = {
  lexical: 0,
  "word-order": 1,
  "verb-form": 2,
  case: 3,
  gender: 4,
  grammar: 5,
  spelling: 6,
  punctuation: 7,
};

// LanguageTool explains in German only, and its message often gives the answer away. So the learner
// gets these sentences instead. Only the tags LANGUAGETOOL_TAGS can produce are listed.
type LanguageToolTag = "lexical" | "spelling" | "punctuation" | "grammar";

const LANGUAGETOOL_WORDS: Record<LanguageToolTag, Record<L1, { hint: string; rule: string }>> = {
  lexical: {
    en: { hint: "Check whether this is the right word.", rule: "Word choice: a different word is needed here." },
    es: { hint: "Comprueba si esta es la palabra correcta.", rule: "Elección de palabra: aquí se necesita otra palabra." },
  },
  spelling: {
    en: { hint: "Check how this is written.", rule: "Spelling: this includes capital letters and compound words." },
    es: { hint: "Revisa cómo se escribe.", rule: "Ortografía: incluye las mayúsculas y las palabras compuestas." },
  },
  punctuation: {
    en: { hint: "Check the punctuation here.", rule: "Punctuation: a mark is missing, extra or wrong." },
    es: { hint: "Revisa la puntuación.", rule: "Puntuación: falta un signo, sobra o no es el correcto." },
  },
  grammar: {
    en: { hint: "Check the grammar here.", rule: "Grammar: a word form or the word order is wrong." },
    es: { hint: "Revisa la gramática aquí.", rule: "Gramática: la forma de una palabra o su orden es incorrecto." },
  },
};

// Categories about how a text reads or looks, not about whether its German is wrong.
const NOT_ERRORS = new Set([
  "STYLE",
  "TYPOGRAPHY",
  "REDUNDANCY",
  "COLLOQUIALISMS",
  "REGIONALISM",
  "GENDER_NEUTRALITY",
]);

const LANGUAGETOOL_TAGS: Record<string, LanguageToolTag> = {
  TYPOS: "spelling",
  CASING: "spelling",
  COMPOUNDING: "spelling",
  CONFUSED_WORDS: "lexical",
  PUNCTUATION: "punctuation",
};

// Some whitespace rules sit in other categories, so they are recognised by their id.
const isError = (match: GrammarMatch) => !NOT_ERRORS.has(match.categoryId) && !match.ruleId.includes("WHITESPACE");

interface Span {
  offset: number;
  length: number;
}

/** Spans that only touch do not overlap: they are two neighbouring words. */
const overlaps = (a: Span, b: Span) => a.offset < b.offset + b.length && b.offset < a.offset + a.length;

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const insideWord = (text: string, at: number) =>
  LETTER_OR_DIGIT.test(text.charAt(at - 1)) && LETTER_OR_DIGIT.test(text.charAt(at));

/** Where `wrong` stands in the text as whole words, so "ein" is never found inside "meinen". */
function places(text: string, wrong: string): Span[] {
  const found: Span[] = [];
  if (wrong === "") return found;
  for (let at = text.indexOf(wrong); at >= 0; at = text.indexOf(wrong, at + 1)) {
    if (!insideWord(text, at) && !insideWord(text, at + wrong.length)) found.push({ offset: at, length: wrong.length });
  }
  return found;
}

// Words and single punctuation marks. Spacing is left out, as LanguageTool's whitespace rules are.
const TOKEN = /[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu;
// The costs of lining up the words before and after a fix. Replacing a word by a form of it ("ein",
// "einen": the same first letter is enough to tell) is the cheapest way to read a change. Replacing it
// by an unrelated word costs as much as removing one and adding the other, so that a moved word is read
// as moved, not as every word on the way having been replaced.
const ADD_OR_REMOVE = 2;
const REPLACE_FORM = 1;
const REPLACE_OTHER = 2 * ADD_OR_REMOVE;
const replaceCost = (a: string, b: string) => {
  if (a === b) return 0;
  return a.charAt(0).toLowerCase() === b.charAt(0).toLowerCase() ? REPLACE_FORM : REPLACE_OTHER;
};

/**
 * What a fix changes, word by word: "3=einen" replaces the fourth word, "3-" removes it, "3+nicht"
 * adds a word before it. Fixes are compared by these, so it does not matter how much of the text
 * around a mistake each source quoted. Two fixes that give the same German give the same set.
 */
function changes(text: string, span: Span, replacement: string): Set<string> {
  const fixed = text.slice(0, span.offset) + replacement + text.slice(span.offset + span.length);
  const before: string[] = text.match(TOKEN) ?? [];
  const after: string[] = fixed.match(TOKEN) ?? [];
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const a = before.slice(start, before.length - end);
  const b = after.slice(start, after.length - end);

  // cost[i][j] is the cheapest way to turn a from i on into b from j on.
  const cost = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const step = (i: number, j: number) => ({
    replace: i < a.length && j < b.length ? cost[i + 1]![j + 1]! + replaceCost(a[i]!, b[j]!) : Infinity,
    remove: i < a.length ? cost[i + 1]![j]! + ADD_OR_REMOVE : Infinity,
    add: j < b.length ? cost[i]![j + 1]! + ADD_OR_REMOVE : Infinity,
  });
  for (let i = a.length; i >= 0; i--) {
    for (let j = b.length; j >= 0; j--) {
      if (i < a.length || j < b.length) cost[i]![j] = Math.min(...Object.values(step(i, j)));
    }
  }

  const changed = new Set<string>();
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    const { replace, remove } = step(i, j);
    if (replace === cost[i]![j]) {
      if (a[i] !== b[j]) changed.add(`${start + i}=${b[j]}`);
      i++;
      j++;
    } else if (remove === cost[i]![j]) {
      changed.add(`${start + i}-`);
      i++;
    } else {
      changed.add(`${start + i}+${b[j]}`);
      j++;
    }
  }
  return changed;
}

const contains = (all: Set<string>, part: Set<string>) => [...part].every((change) => all.has(change));

interface LanguageToolFinding {
  match: GrammarMatch;
  /** One set of changes for each replacement that changes anything. */
  fixes: Set<string>[];
}

/** The replacement of this match that makes the most of these changes and no others, if any does. */
const agreeing = (finding: LanguageToolFinding, coach: Set<string>) =>
  finding.fixes.filter((fix) => contains(coach, fix)).sort((a, b) => b.size - a.size)[0];

interface CoachFinding {
  error: CoachError;
  span: Span;
  changed: Set<string>;
}

/**
 * Gives each Coach error its place. Of several places, one where LanguageTool proposes the same fix
 * wins, then one it flagged at all. Each place is used once. An error whose words are not in the text,
 * or whose fix changes nothing, is dropped: it cannot be shown or checked.
 */
function locate(text: string, errors: CoachOutput["errors"], found: readonly LanguageToolFinding[]) {
  const taken = new Set<string>();
  const located: CoachFinding[] = [];
  for (const error of errors) {
    const free = places(text, error.wrong)
      .filter((span) => !taken.has(`${span.offset} ${span.length}`))
      .map((span) => ({ error, span, changed: changes(text, span, error.right) }));
    const best =
      free.find(({ changed }) => found.some((f) => agreeing(f, changed))) ??
      free.find(({ span }) => found.some((f) => overlaps(span, f.match))) ??
      free[0];
    if (!best || best.changed.size === 0) continue;
    taken.add(`${best.span.offset} ${best.span.length}`);
    located.push(best);
  }
  // One mistake counts once: an error whose changes another one also makes is left out.
  return located.filter(
    (one, i) =>
      !located.some(
        (other, j) =>
          i !== j && contains(other.changed, one.changed) && (other.changed.size > one.changed.size || j < i),
      ),
  );
}

/**
 * `coachErrors` or `ltMatches` is undefined when that source could not be reached; an empty list means
 * it found nothing. Both must have been given this very `text`, and it must be in Unicode NFC: call
 * `normalize("NFC")` on what the learner typed before sending it anywhere. The Coach's answer arrives in
 * NFC and would not be found in decomposed text, so such text is refused instead of passing as correct.
 */
export function mergeCorrections(
  text: string,
  coachErrors: CoachOutput["errors"] | undefined,
  ltMatches: readonly GrammarMatch[] | undefined,
  context: { lang: L1; sublevelId: string; clock: Clock },
): CorrectionResult {
  if (text !== text.normalize("NFC")) throw new Error("mergeCorrections needs text in Unicode NFC");
  if (!coachErrors && !ltMatches) return { kind: "no-feedback" };
  const found: LanguageToolFinding[] = (ltMatches ?? []).filter(isError).map((match) => ({
    match,
    fixes: match.replacements.map((r) => changes(text, match, r)).filter((fix) => fix.size > 0),
  }));
  const coach = locate(text, coachErrors ?? [], found).map((finding) => {
    // LanguageTool may need several matches to say what the Coach said in one.
    const confirmed = new Set(found.flatMap((f) => [...(agreeing(f, finding.changed) ?? [])]));
    return { ...finding, sure: contains(confirmed, finding.changed) };
  });

  const fromCoach: Correction[] = coach.map(({ error, span, sure }) => ({
    ...span,
    wrong: error.wrong,
    tag: error.tag,
    status: sure ? "sure" : "unsure",
    hint: error.hint,
    right: error.right,
    rule: error.rule,
  }));
  // A match is left out only when a Coach fix already does what it proposes. One that proposes
  // something else, or nothing, stays: it may be about a mistake the Coach missed.
  const onlyLanguageTool: Correction[] = found
    .filter((f) => !coach.some(({ changed }) => agreeing(f, changed)))
    .map(({ match }) => {
      const tag = LANGUAGETOOL_TAGS[match.categoryId] ?? "grammar";
      return {
        offset: match.offset,
        length: match.length,
        wrong: text.slice(match.offset, match.offset + match.length),
        tag,
        status: "unsure",
        ...LANGUAGETOOL_WORDS[tag][context.lang],
        right: match.replacements[0],
      };
    });

  const ranked = [...fromCoach, ...onlyLanguageTool].sort(
    (a, b) =>
      SEVERITY[a.tag] - SEVERITY[b.tag] ||
      Number(a.status === "unsure") - Number(b.status === "unsure") ||
      a.offset - b.offset,
  );
  const at = context.clock.now().toISOString();
  return {
    kind: "feedback",
    shown: ranked.slice(0, MAX_SHOWN),
    more: Math.max(0, ranked.length - MAX_SHOWN),
    log: coach
      .filter(({ sure }) => sure)
      .map(({ error }) => ({
        at,
        source: "coach",
        sublevelId: context.sublevelId,
        tags: [error.tag],
        wrong: error.wrong,
        right: error.right,
      })),
  };
}

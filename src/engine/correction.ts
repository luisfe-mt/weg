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
  /** `sure` only when the Coach and LanguageTool both flagged this place. */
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

// LanguageTool explains in German only, and its message often gives the answer away. So its findings
// get a hint and a name from here, in the learner's language, and the message comes after the name.
const LANGUAGETOOL_WORDS: Record<CorrectionTag, Record<L1, { name: string; hint: string }>> = {
  lexical: {
    en: { name: "Word choice", hint: "Check whether this is the right word." },
    es: { name: "Elección de palabra", hint: "Comprueba si esta es la palabra correcta." },
  },
  "word-order": {
    en: { name: "Word order", hint: "Check the order of the words here." },
    es: { name: "Orden de las palabras", hint: "Revisa el orden de las palabras." },
  },
  "verb-form": {
    en: { name: "Verb form", hint: "Check the form of the verb." },
    es: { name: "Forma verbal", hint: "Revisa la forma del verbo." },
  },
  case: {
    en: { name: "Case", hint: "Check the case here." },
    es: { name: "Caso", hint: "Revisa el caso." },
  },
  gender: {
    en: { name: "Gender", hint: "Check the gender of the noun." },
    es: { name: "Género", hint: "Revisa el género del sustantivo." },
  },
  grammar: {
    en: { name: "Grammar", hint: "Check the grammar here." },
    es: { name: "Gramática", hint: "Revisa la gramática aquí." },
  },
  spelling: {
    en: { name: "Spelling", hint: "Check the spelling, capital letters included." },
    es: { name: "Ortografía", hint: "Revisa la ortografía, también las mayúsculas." },
  },
  punctuation: {
    en: { name: "Punctuation", hint: "Check the punctuation here." },
    es: { name: "Puntuación", hint: "Revisa la puntuación." },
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

const LANGUAGETOOL_TAGS: Record<string, CorrectionTag> = {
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

/** Where `wrong` stands in the text: as whole words if it does so anywhere, so "ein" is not found in "mein". */
function places(text: string, wrong: string): Span[] {
  const all: Span[] = [];
  if (wrong === "") return all;
  for (let at = text.indexOf(wrong); at >= 0; at = text.indexOf(wrong, at + 1)) {
    all.push({ offset: at, length: wrong.length });
  }
  const whole = all.filter((s) => !insideWord(text, s.offset) && !insideWord(text, s.offset + s.length));
  return whole.length > 0 ? whole : all;
}

/**
 * Gives each Coach error its place. Of several places, one LanguageTool also flagged wins. Each place
 * is used once. An error whose words are not in the text is dropped: it cannot be shown or checked.
 */
function locate(text: string, errors: CoachOutput["errors"], matches: readonly GrammarMatch[]) {
  const taken = new Set<string>();
  const located: Array<{ error: CoachError; span: Span }> = [];
  for (const error of errors) {
    if (error.wrong === error.right) continue;
    const free = places(text, error.wrong).filter((s) => !taken.has(`${s.offset} ${s.length}`));
    const span = free.find((s) => matches.some((m) => overlaps(s, m))) ?? free[0];
    if (!span) continue;
    taken.add(`${span.offset} ${span.length}`);
    located.push({ error, span });
  }
  return located;
}

/**
 * `coachErrors` or `ltMatches` is undefined when that source could not be reached; an empty list means
 * it found nothing. Both must have been given this very `text`.
 */
export function mergeCorrections(
  text: string,
  coachErrors: CoachOutput["errors"] | undefined,
  ltMatches: readonly GrammarMatch[] | undefined,
  context: { lang: L1; sublevelId: string; clock: Clock },
): CorrectionResult {
  if (!coachErrors && !ltMatches) return { kind: "no-feedback" };
  const matches = (ltMatches ?? []).filter(isError);
  const coach = locate(text, coachErrors ?? [], matches);

  const fromCoach: Correction[] = coach.map(({ error, span }) => ({
    ...span,
    wrong: error.wrong,
    tag: error.tag,
    status: matches.some((m) => overlaps(span, m)) ? "sure" : "unsure",
    hint: error.hint,
    right: error.right,
    rule: error.rule,
  }));
  // A match on the same place as a Coach error is that error, already listed above.
  const onlyLanguageTool: Correction[] = matches
    .filter((match) => !coach.some(({ span }) => overlaps(span, match)))
    .map((match) => {
      const tag = LANGUAGETOOL_TAGS[match.categoryId] ?? "grammar";
      const { name, hint } = LANGUAGETOOL_WORDS[tag][context.lang];
      return {
        offset: match.offset,
        length: match.length,
        wrong: text.slice(match.offset, match.offset + match.length),
        tag,
        status: "unsure",
        hint,
        right: match.replacements[0],
        rule: `${name}. LanguageTool: ${match.message}`,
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
      .filter(({ span }) => matches.some((m) => overlaps(span, m)))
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

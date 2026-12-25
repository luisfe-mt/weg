// North star section 7: LanguageTool checks every correction, what the two disagree on is shown as
// "unsure", and at most the 3 most important errors are shown, each with the hint before the fix.
import type { CoachOutput, L1 } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { ErrorEntry, ErrorTag } from "../ports/error-log";
import type { GrammarMatch } from "../ports/grammar-check";

const MAX_SHOWN = 3;

// Comparing one place costs more the longer the quote is, and a long quote in a text that repeats one
// word stands in hundreds of places. So for each Coach error on its own, the places compared for its
// quote share this many characters: the number of places times the quote's length stays near it.
const COMPARED_CHARS = 8000;
const MIN_COMPARED = 4;

type CoachError = CoachOutput["errors"][number];
/** `grammar` is LanguageTool's: its categories do not say whether it is case, gender or word order. */
export type CorrectionTag = Exclude<ErrorTag, "style"> | "grammar";

export interface Correction {
  /** Where the error is in the learner's text, in UTF-16 units (as String.slice counts). */
  offset: number;
  length: number;
  wrong: string;
  tag: CorrectionTag;
  /** `sure` only when LanguageTool proposes the Coach's fix and no other for the same words. */
  status: "sure" | "unsure";
  /** Shown first, so the learner can correct it alone. */
  hint: string;
  /** Absent when LanguageTool offers no replacement; "" means the words must go. */
  right?: string;
  rule: string;
  /**
   * Set when LanguageTool would change the same words differently from the Coach's `right`: what it
   * quoted and what it would put there. Show both; the item is one mistake and is `unsure`.
   */
  languageToolSays?: Array<{ wrong: string; right: string }>;
}

export type CorrectionResult =
  | { kind: "no-feedback" }
  | {
      kind: "feedback";
      shown: Correction[];
      /** How many further corrections there are, for "2 more". */
      more: number;
      /**
       * Coach remarks that cannot be shown: their words are not in the text, or their fix changes
       * nothing. Above 0, the text must not be called free of errors.
       */
      unplaced: number;
      /**
       * For every sure correction, shown or not. An unsure one is logged only as `unconfirmed`, with its
       * kind and no fix, and only when both sources see a mistake in the same words.
       */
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

// What is shown first when there is nothing better: the hint names the kind of mistake and no German.
const GENERAL_HINTS: Record<CorrectionTag, Record<L1, string>> = {
  lexical: { en: "Check whether this is the right word.", es: "Comprueba si esta es la palabra correcta." },
  "word-order": { en: "Check the order of the words here.", es: "Revisa el orden de las palabras." },
  "verb-form": { en: "Check the form of the verb.", es: "Revisa la forma del verbo." },
  case: { en: "Check the case here.", es: "Revisa el caso." },
  gender: { en: "Check the gender of the noun.", es: "Revisa el género del sustantivo." },
  grammar: { en: "Check the grammar here.", es: "Revisa la gramática aquí." },
  spelling: { en: "Check how this is written.", es: "Revisa cómo se escribe." },
  punctuation: { en: "Check the punctuation here.", es: "Revisa la puntuación." },
};

// LanguageTool explains in German only, and its message often gives the answer away. So the learner
// gets these sentences instead. Only the tags LANGUAGETOOL_TAGS can produce are listed.
type LanguageToolTag = "lexical" | "spelling" | "punctuation" | "grammar";

const LANGUAGETOOL_RULES: Record<LanguageToolTag, Record<L1, string>> = {
  lexical: {
    en: "Word choice: a different word is needed here.",
    es: "Elección de palabra: aquí se necesita otra palabra.",
  },
  spelling: {
    en: "Spelling: this includes capital letters and compound words.",
    es: "Ortografía: incluye las mayúsculas y las palabras compuestas.",
  },
  punctuation: {
    en: "Punctuation: a mark is missing, extra or wrong.",
    es: "Puntuación: falta un signo, sobra o no es el correcto.",
  },
  grammar: {
    en: "Grammar: something here is wrong, missing or not needed, such as a word form, the word order or a comma.",
    es: "Gramática: aquí algo está mal, falta o sobra, por ejemplo la forma o el orden de las palabras, o una coma.",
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
  MULTITOKEN_SPELLING: "spelling",
  CASING: "spelling",
  COMPOUNDING: "spelling",
  CONFUSED_WORDS: "lexical",
  PUNCTUATION: "punctuation",
  // LanguageTool keeps a second category for comma rules.
  HILFESTELLUNG_KOMMASETZUNG: "punctuation",
};

const tagOf = (match: GrammarMatch) => LANGUAGETOOL_TAGS[match.categoryId] ?? "grammar";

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

const escaped = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where `wrong` stands in the text as whole words, so "ein" is never found inside "meinen". The places
 * that have it character for character come first. Those that differ in spacing are for when there are
 * none, because the Coach often quotes a line break or two spaces as one space. One across a line
 * break is returned even so: the words may be right on one line and wrong across two.
 */
function places(text: string, wrong: string, free: (span: Span) => boolean): Span[] {
  const words = wrong.trim().split(/\s+/);
  if (words[0] === "") return [];
  const usable = (span: Span) =>
    !insideWord(text, span.offset) && !insideWord(text, span.offset + span.length) && free(span);
  const exact: Span[] = [];
  for (let at = text.indexOf(wrong); at >= 0; at = text.indexOf(wrong, at + 1)) {
    exact.push({ offset: at, length: wrong.length });
  }
  // Built from escaped words only, so nothing the Coach wrote acts as a pattern. The lookahead finds
  // places that overlap, and leaves it to matchAll to move on: stepping by hand into the middle of an
  // emoji finds the same place for ever.
  const pattern = new RegExp(`(?=(${words.map(escaped).join("\\s+")}))`, "gu");
  const spaced = Array.from(text.matchAll(pattern), (match) => ({
    offset: match.index,
    length: (match[1] ?? "").length,
  })).filter(usable);
  const found = exact.filter(usable);
  if (found.length === 0) return spaced;
  const acrossLines = (span: Span) => text.slice(span.offset, span.offset + span.length).includes("\n");
  return [...found, ...spaced.filter((span) => acrossLines(span) && !wrong.includes("\n"))];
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
 * What a fix changes, word by word: "3=einen" replaces the fourth word, "3-" removes it, "3+0=nicht"
 * and "3+1=mehr" add two words before it, in that order. Fixes are compared by these, so it does not matter how much of the text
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
  for (let i = 0, j = 0, added = 0; i < a.length || j < b.length; ) {
    const { replace, remove } = step(i, j);
    if (replace === cost[i]![j]) {
      if (a[i] !== b[j]) changed.add(`${start + i}=${b[j]}`);
      i++;
      j++;
      added = 0;
    } else if (remove === cost[i]![j]) {
      // No reset here: a removal is always read before the words added at its place.
      changed.add(`${start + i}-`);
      i++;
    } else {
      changed.add(`${start + i}+${added++}=${b[j]}`);
      j++;
    }
  }
  return changed;
}

const contains = (all: Set<string>, part: Set<string>) => [...part].every((change) => all.has(change));

/** The place a change is made: "3" is the fourth word, "3+" the gap before it. */
const position = (change: string) => /^\d+\+?/.exec(change)![0];
const positions = (changed: Set<string>) => new Set([...changed].map(position));

/** Whether a fix does part of what the Coach's does: at every place it touches, exactly the same. */
function isPartOf(fix: Set<string>, coach: Set<string>) {
  const touched = positions(fix);
  return contains(coach, fix) && [...coach].every((change) => fix.has(change) || !touched.has(position(change)));
}

interface LanguageToolFinding {
  match: GrammarMatch;
  /** One for each replacement that changes anything. */
  fixes: Array<{ replacement: string; changed: Set<string> }>;
  /**
   * Whether it proposes one thing. For a grammar mistake LanguageTool often lists several forms
   * ("dem Mann", "den Mann", "des Mannes"), sorted by spelling and not by what the sentence needs,
   * so one of several matching the Coach says nothing. Spelling and other suggestions are different
   * words, and any of them can match.
   */
  decided: boolean;
}

function findingOf(text: string, match: GrammarMatch): LanguageToolFinding {
  const fixes = match.replacements
    .map((replacement) => ({ replacement, changed: changes(text, match, replacement) }))
    .filter(({ changed }) => changed.size > 0);
  const different = new Set(fixes.map(({ changed }) => [...changed].join(" ")));
  return { match, fixes, decided: tagOf(match) !== "grammar" || different.size === 1 };
}

/** The changes of the replacement that does the most of the Coach's fix and nothing else, if any does. */
const agreeing = (finding: LanguageToolFinding, coach: Set<string>) =>
  finding.fixes
    .map(({ changed }) => changed)
    .filter((fix) => isPartOf(fix, coach))
    .sort((a, b) => b.size - a.size)[0];

/** The replacement that changes only places the Coach changes, but differently, if the match has no agreeing one. */
function differing(finding: LanguageToolFinding, coach: Set<string>) {
  if (agreeing(finding, coach)) return undefined;
  const places = positions(coach);
  return finding.fixes.find(({ changed }) => [...positions(changed)].every((place) => places.has(place)));
}

/**
 * Whether these parts of the Coach's fix give all of it: one alone, or several that share no change.
 * LanguageTool may need several matches to say what the Coach said in one, but two that both add the
 * same word would add it twice.
 */
function giveAll(parts: Set<string>[], coach: Set<string>) {
  const distinct = [...new Map(parts.map((part) => [[...part].join(" "), part])).values()];
  if (distinct.some((part) => part.size === coach.size)) return true;
  const together = new Set(distinct.flatMap((part) => [...part]));
  return together.size === coach.size && distinct.reduce((sum, part) => sum + part.size, 0) === coach.size;
}

interface CoachFinding {
  error: CoachError;
  span: Span;
  changed: Set<string>;
}

const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];
const lower = (words: string[]) => words.map((word) => word.toLowerCase());
/** Whether `run` stands in `words`, unbroken and in order. */
const hasRun = (words: string[], run: string[]) =>
  words.some((_, at) => run.every((word, i) => words[at + i] === word));

/** What a fix brings in: the words the learner wrote, and what should stand there. */
interface Answer {
  wrong: string;
  right: string;
}

/**
 * Whether a hint tells the learner what the fix is. Words the learner already wrote may be quoted, so
 * that pointing at "ein" or "der" is not mistaken for the answer. What counts is what the fix brings in:
 * a new word, a new pair of neighbours (word order), the whole corrected phrase, and new capitals or
 * punctuation.
 */
function givesAway(hint: string, { wrong, right }: Answer): boolean {
  const [said, before, after] = [wordsOf(hint), wordsOf(wrong), wordsOf(right)];
  const [saidLow, beforeLow, afterLow] = [lower(said), lower(before), lower(after)];
  const newWord = after.some((word, i) => {
    const low = afterLow[i]!;
    if (!beforeLow.includes(low)) return saidLow.includes(low);
    // Only the capitals are new, so only the very same spelling gives them away.
    return !before.includes(word) && said.includes(word);
  });
  const newNeighbours = afterLow.slice(1).some((next, i) => {
    const pair = [afterLow[i]!, next];
    return !hasRun(beforeLow, pair) && hasRun(saidLow, pair);
  });
  if (newWord || newNeighbours || afterLow.length < 2) return newWord || newNeighbours;
  if (afterLow.join(" ") !== beforeLow.join(" ")) return hasRun(saidLow, afterLow);
  // The words are the same, so the fix is in the punctuation, and the phrase is compared with it.
  const marked = (text: string): string[] => text.toLowerCase().match(TOKEN) ?? [];
  return marked(right).join(" ") !== marked(wrong).join(" ") && hasRun(marked(hint), marked(right));
}

/**
 * Gives each Coach error its place. Of several places, one where LanguageTool proposes the same fix
 * wins, then one it flagged at all. Each place is used once. An error whose words are not in the text,
 * or whose fix changes nothing, cannot be shown or checked: it is counted in `unplaced`. The same remark
 * once more than its words occur is only a repetition.
 */
function locate(text: string, errors: CoachOutput["errors"], found: readonly LanguageToolFinding[]) {
  const taken = new Set<string>();
  const located: CoachFinding[] = [];
  let unplaced = 0;
  for (const error of errors) {
    const free = places(text, error.wrong, (span) => !taken.has(`${span.offset} ${span.length}`));
    const compare = (span: Span) => ({ error, span, changed: changes(text, span, error.right) });
    const flagged = free.filter((span) => found.some((f) => overlaps(span, f.match)));
    // Those LanguageTool flagged come first, so that the limit does not cut them off.
    const limit = Math.max(MIN_COMPARED, Math.floor(COMPARED_CHARS / error.wrong.length));
    const compared = (found.length > 0 ? [...new Set([...flagged, ...free])].slice(0, limit) : []).map(compare);
    const fallback = flagged[0] ?? free[0];
    const best =
      compared.find(({ changed }) => found.some((f) => agreeing(f, changed))) ??
      (fallback && (compared.find(({ span }) => span === fallback) ?? compare(fallback)));
    if (!best || best.changed.size === 0) {
      const repeated = located.some((l) => l.error.wrong === error.wrong && l.error.right === error.right);
      if (!repeated) unplaced++;
      continue;
    }
    taken.add(`${best.span.offset} ${best.span.length}`);
    located.push(best);
  }
  // One mistake counts once: an error whose changes another one also makes is left out.
  const kept = located.filter(
    (one, i) =>
      !located.some(
        (other, j) =>
          i !== j && contains(other.changed, one.changed) && (other.changed.size > one.changed.size || j < i),
      ),
  );
  return { kept, unplaced };
}

/** How many words stand before `offset`, and the last two of them: to say where an error is. */
export function placeOf(text: string, offset: number): { words: number; after: string } {
  const before = text.slice(0, offset).split(/\s+/).filter((word) => LETTER_OR_DIGIT.test(word));
  return { words: before.length, after: before.slice(-2).join(" ") };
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
  const found = (ltMatches ?? []).filter(isError).map((match) => findingOf(text, match));
  const quoted = (match: GrammarMatch) => text.slice(match.offset, match.offset + match.length);
  const { kept, unplaced } = locate(text, coachErrors ?? [], found);
  const coach = kept.map((finding) => {
    const others = found.flatMap((f) => {
      const other = differing(f, finding.changed);
      return other ? [{ wrong: quoted(f.match), right: other.replacement }] : [];
    });
    const parts = found.filter((f) => f.decided).flatMap((f) => agreeing(f, finding.changed) ?? []);
    const sure = others.length === 0 && giveAll(parts, finding.changed);
    // A grammar match that has the Coach's fix among several suggestions: something is wrong there, but
    // which form is right is not confirmed.
    const listed = found.flatMap((f) => agreeing(f, finding.changed) ?? []);
    return { ...finding, others, sure, kindOnly: !sure && others.length === 0 && giveAll(listed, finding.changed) };
  });

  const fromCoach: Correction[] = coach.map(({ error, span, sure, others }) => ({
    ...span,
    wrong: error.wrong,
    tag: error.tag,
    status: sure ? "sure" : "unsure",
    hint: error.hint,
    right: error.right,
    rule: error.rule,
    ...(others.length > 0 && { languageToolSays: others }),
  }));
  // A match is left out only when a Coach item already covers it: its fix does what the match proposes,
  // or the two change the same words differently and the item names both. One that changes other words,
  // or nothing, stays: it may be about a mistake the Coach missed.
  const onlyLanguageTool: Correction[] = found
    .filter((f) => !coach.some(({ changed }) => agreeing(f, changed) || differing(f, changed)))
    .map(({ match }) => {
      const tag = tagOf(match);
      return {
        offset: match.offset,
        length: match.length,
        wrong: quoted(match),
        tag,
        status: "unsure",
        hint: GENERAL_HINTS[tag][context.lang],
        rule: LANGUAGETOOL_RULES[tag][context.lang],
        right: match.replacements[0],
      };
    });

  const ranked = [...fromCoach, ...onlyLanguageTool].sort(
    (a, b) =>
      SEVERITY[a.tag] - SEVERITY[b.tag] ||
      Number(a.status === "unsure") - Number(b.status === "unsure") ||
      a.offset - b.offset,
  );
  // No hint may give away any answer, its own or another item's, whichever checker it is from.
  const answers: Answer[] = [
    ...(coachErrors ?? []),
    ...onlyLanguageTool.flatMap(({ wrong, right }) => (right === undefined ? [] : [{ wrong, right }])),
    ...fromCoach.flatMap(({ languageToolSays }) => languageToolSays ?? []),
  ];
  const shown = ranked.slice(0, MAX_SHOWN).map((correction) =>
    answers.some((answer) => givesAway(correction.hint, answer))
      ? { ...correction, hint: GENERAL_HINTS[correction.tag][context.lang] }
      : correction,
  );
  const at = context.clock.now().toISOString();
  return {
    kind: "feedback",
    shown,
    more: Math.max(0, ranked.length - MAX_SHOWN),
    unplaced,
    log: coach
      .filter(({ sure, kindOnly }) => sure || kindOnly)
      .map(({ error, sure }) => ({
        at,
        source: "coach",
        sublevelId: context.sublevelId,
        tags: [error.tag],
        wrong: error.wrong,
        right: sure ? error.right : "",
        ...(!sure && { unconfirmed: true }),
      })),
  };
}

// The 95% rule (north star P3) as pure code. The word rules repeat scripts/lib/lemma.mjs,
// which checks the curriculum; the parity test keeps the two from drifting apart (ADR 0007).
import { CLAUSE_PUNCTUATION, splitVerbs, verbWithZu } from "./separable";

/** North star section 2, P3: a generated text has 95% or more words the learner knows. */
export const MIN_KNOWN_SHARE = 0.95;

/** The part of the data/lemma/ tables the check reads. An adapter loads them. */
export interface CoverageTables {
  /** Keyed by lemma. */
  lemmas: ReadonlyMap<string, { readonly pos: readonly string[] }>;
  /** Word form to every lemma it may belong to. */
  forms: ReadonlyMap<string, readonly string[]>;
}

export interface CoverageResult {
  /** 0 to 1. A text with no word to judge scores 0, so it is never shown. */
  knownShare: number;
  /** Words judged: numbers, punctuation and the words in `names` are not counted. */
  tokenCount: number;
  /** In order of first appearance. */
  unknown: { lemma: string; count: number }[];
  /** Capitalised words left out of the count as names, one entry per occurrence. */
  names: string[];
}

// Endings tried on a taught word Wiktionary has no table for (a new compound). When the tables do
// know the longer word, see isKnownWithEnding.
const ENDINGS = ["ern", "en", "es", "er", "se", "e", "n", "s"];
// Never put an ending on these: it turns a small word into a hard one ("sich" into "sicher",
// "ob" into "oben"). Their own forms are in the table.
const CLOSED_CLASS_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "intj"]);

const lower = (word: string) => word.toLocaleLowerCase("de");
const isCapitalised = (word: string) => word.charAt(0) !== lower(word.charAt(0));

/** Sentences of clauses of word tokens. Digits and punctuation are dropped. */
function tokenize(text: string): string[][][] {
  return text
    .split(/[.!?:;…\n]+|_{2,}/u)
    .map((sentence) =>
      sentence
        .split(CLAUSE_PUNCTUATION)
        .map((clause): string[] => clause.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [])
        .filter((clause) => clause.length > 0),
    )
    .filter((sentence) => sentence.length > 0);
}

/** Base words a token may belong to. At the start of a sentence both spellings count. */
function candidates(token: string, tables: CoverageTables, sentenceInitial: boolean): readonly string[] {
  const lookUp = (word: string) => tables.forms.get(word) ?? (tables.lemmas.has(word) ? [word] : []);
  const exact = lookUp(token);
  const found =
    !isCapitalised(token) || (exact.length > 0 && !sentenceInitial)
      ? exact
      : [...new Set([...exact, ...lookUp(lower(token))])];
  if (found.length > 0) return found;
  const withZu = verbWithZu(lower(token), tables);
  return withZu ? [withZu] : [];
}

/** An unknown capitalised word ending in a noun is an untaught compound, not a name. */
function endsInNoun(token: string, tables: CoverageTables): boolean {
  for (let cut = 3; cut <= token.length - 5; cut++) {
    const tail = token.charAt(cut).toLocaleUpperCase("de") + token.slice(cut + 1);
    if (tables.lemmas.get(tail)?.pos.includes("noun")) return true;
  }
  return false;
}

const isClosedClass = (word: string, tables: CoverageTables) =>
  tables.lemmas.get(word)?.pos.some((pos) => CLOSED_CLASS_POS.has(pos)) ?? false;

/** The tables file "etlichen" under "etlich", not under the taught pronoun "etliche". */
function isFormOfClosedWord(
  token: string,
  lemmas: readonly string[],
  known: ReadonlySet<string>,
  tables: CoverageTables,
): boolean {
  // Not the bare stem itself: "einig" (agreed) is not the pronoun "einige".
  return lemmas.some((l) => l !== lower(token) && known.has(`${l}e`) && isClosedClass(`${l}e`, tables));
}

/**
 * Whether `token` is a `known` word plus ending, as a taught word the tables lack would be.
 * A token the tables know under `lemmas` must also be filed with the known word: "Lehrern" and
 * "Lehrer" are both under "lehren", but "Politiker" is not under "Politik". A known word that is
 * nowhere in the tables ("Hausaufgabe") cannot be compared, so the ending counts.
 */
function isKnownWithEnding(
  token: string,
  lemmas: readonly string[],
  known: ReadonlySet<string>,
  tables: CoverageTables,
): boolean {
  return ENDINGS.some((ending) => {
    const stem = token.slice(0, -ending.length);
    if (!token.endsWith(ending) || !known.has(stem) || isClosedClass(stem, tables)) return false;
    // A base word stands for itself only: "schon" is also listed as a form of the verb "schonen".
    const bases = tables.lemmas.has(stem) ? [stem] : (tables.forms.get(stem) ?? []);
    return lemmas.length === 0 || bases.length === 0 || lemmas.some((l) => bases.includes(l));
  });
}

/**
 * Share of the words of `text` whose base word is in `known`. A split verb counts once, as the
 * joined verb. An ambiguous form
 * counts as known when any of its lemmas is known. Closed-class words get no
 * free pass: they must be in `known` like any other word.
 *
 * A capitalised word no table knows cannot be told apart from a name. Without
 * `declaredNames` it is taken for one, as in scripts/lib/lemma.mjs. With it (for a
 * generated text) only the declared words are, and any other one counts as unknown.
 */
export function checkCoverage(
  text: string,
  known: ReadonlySet<string>,
  tables: CoverageTables,
  declaredNames?: ReadonlySet<string>,
  /** Told of every word in order, for the measurement of data/lookup-set/. */
  onWord?: (word: { known: boolean; lemma?: string; counted: boolean; joinedTo?: number }) => void,
): CoverageResult {
  let tokenCount = 0;
  let knownCount = 0;
  const unknown = new Map<string, number>();
  const names: string[] = [];

  let position = 0;
  for (const clauses of tokenize(text)) {
    const sentence = clauses.flat();
    // Positions in the sentence: of a split verb, the joined verb; of its prefix, that verb.
    const joined = new Map<number, string>();
    const prefixOf = new Map<number, number>();
    let start = 0;
    for (const clause of clauses) {
      const found = splitVerbs(
        clause,
        (i) => candidates(clause[i]!, tables, start + i === 0),
        start === 0,
        (lemma) => isClosedClass(lemma, tables),
        known,
        tables,
      );
      for (const split of found) {
        joined.set(start + split.verb, split.lemma);
        prefixOf.set(start + split.prefix, position + start + split.verb);
      }
      start += clause.length;
    }
    position += sentence.length;

    sentence.forEach((token, i) => {
      const joinedTo = prefixOf.get(i);
      if (joinedTo !== undefined) {
        onWord?.({ known: false, counted: false, joinedTo });
        return;
      }
      const verb = joined.get(i);
      const lemmas = verb ? [verb] : candidates(token, tables, i === 0);
      const isKnown = verb
        ? known.has(verb)
        : known.has(token) ||
          known.has(lower(token)) ||
          lemmas.some((lemma) => known.has(lemma)) ||
          isFormOfClosedWord(token, lemmas, known, tables) ||
          isKnownWithEnding(token, lemmas, known, tables);
      const looksLikeName = !isKnown && lemmas.length === 0 && isCapitalised(token) && !endsInNoun(token, tables);
      if (looksLikeName && (declaredNames?.has(token) ?? true)) {
        names.push(token);
        onWord?.({ known: false, counted: false });
        return;
      }

      tokenCount++;
      onWord?.({ known: isKnown, lemma: lemmas[0] ?? token, counted: true });
      if (isKnown) {
        knownCount++;
        return;
      }
      const lemma = lemmas[0] ?? token;
      unknown.set(lemma, (unknown.get(lemma) ?? 0) + 1);
    });
  }

  return {
    knownShare: tokenCount === 0 ? 0 : knownCount / tokenCount,
    tokenCount,
    unknown: [...unknown].map(([lemma, count]) => ({ lemma, count })),
    names,
  };
}

/** Whether the learner may be shown the text this result was measured on. */
export function isShowable(result: CoverageResult): boolean {
  return result.knownShare >= MIN_KNOWN_SHARE;
}

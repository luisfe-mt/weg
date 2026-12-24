// The 95% rule (north star P3) as pure code. The word rules repeat scripts/lib/lemma.mjs,
// which checks the curriculum; the parity test keeps the two from drifting apart (ADR 0007).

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

// Prefixes a separable verb leaves at the end of the clause: "Ich rufe dich an."
const SEPARABLE_PREFIXES = new Set([
  "ab", "an", "auf", "aus", "bei", "ein", "fest", "her", "hin", "los", "mit", "nach", "statt", "teil",
  "um", "vor", "weg", "weiter", "zu", "zurück", "zusammen", "vorbei", "heraus", "herein", "hinaus",
  "hinein", "herunter", "hinunter", "kennen", "spazieren", "fern", "frei", "hoch", "rein", "raus",
]);
// Endings tried on a taught word Wiktionary has no table for (a new compound). When the tables do
// know the longer word, see isKnownWithEnding.
const ENDINGS = ["ern", "en", "es", "er", "se", "e", "n", "s"];
// Never put an ending on these: it turns a small word into a hard one ("sich" into "sicher",
// "ob" into "oben"). Their own forms are in the table.
const CLOSED_CLASS_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "intj"]);

const lower = (word: string) => word.toLocaleLowerCase("de");
const isCapitalised = (word: string) => word.charAt(0) !== lower(word.charAt(0));

/** Sentences of word tokens. Digits and punctuation are dropped. */
function tokenize(text: string): string[][] {
  return text
    .split(/[.!?:;…\n]+|_{2,}/u)
    .map((sentence): string[] => sentence.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [])
    .filter((sentence) => sentence.length > 0);
}

/** Base words a token may belong to. At the start of a sentence both spellings count. */
function candidates(token: string, tables: CoverageTables, sentenceInitial: boolean): readonly string[] {
  const lookUp = (word: string) => tables.forms.get(word) ?? (tables.lemmas.has(word) ? [word] : []);
  const exact = lookUp(token);
  if (!isCapitalised(token) || (exact.length > 0 && !sentenceInitial)) return exact;
  return [...new Set([...exact, ...lookUp(lower(token))])];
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
 * Share of the words of `text` whose base word is in `known`. An ambiguous form
 * counts as known when any of its lemmas is known. Closed-class words get no
 * free pass: they must be in `known` like any other word.
 *
 * A capitalised word no table knows cannot be told apart from a name. Without
 * `declaredNames` it is taken for one unless it ends in a noun, as in scripts/lib/lemma.mjs.
 * With it (for a generated text) only the declared words are, also with a genitive "s", and
 * any other one counts as unknown.
 */
export function checkCoverage(
  text: string,
  known: ReadonlySet<string>,
  tables: CoverageTables,
  declaredNames?: ReadonlySet<string>,
): CoverageResult {
  let tokenCount = 0;
  let knownCount = 0;
  const unknown = new Map<string, number>();
  const names: string[] = [];

  for (const sentence of tokenize(text)) {
    sentence.forEach((token, i) => {
      const lemmas = candidates(token, tables, i === 0);
      const isKnown =
        known.has(token) ||
        known.has(lower(token)) ||
        lemmas.some((lemma) => known.has(lemma)) ||
        // "rufe ... an" -> anrufen
        sentence.slice(i + 1).some((p) => SEPARABLE_PREFIXES.has(p) && lemmas.some((l) => known.has(p + l))) ||
        isFormOfClosedWord(token, lemmas, known, tables) ||
        isKnownWithEnding(token, lemmas, known, tables);
      const mayBeName = !isKnown && lemmas.length === 0 && isCapitalised(token);
      const isName = declaredNames
        ? declaredNames.has(token) || (token.endsWith("s") && declaredNames.has(token.slice(0, -1)))
        : !endsInNoun(token, tables);
      if (mayBeName && isName) {
        names.push(token);
        return;
      }

      tokenCount++;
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

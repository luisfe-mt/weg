// The 95% rule (north star P3) as pure code. The word rules repeat scripts/lib/lemma.mjs,
// which checks the curriculum; the parity test keeps the two from drifting apart (ADR 0007).
import { readings } from "./readings";
import { BLANK, CLAUSE_PUNCTUATION, splitVerbs, verbWithZu } from "./separable";
import { INNER_STOP } from "./stops";

/** North star section 2, P3: a generated text has 95% or more words the learner knows. */
export const MIN_KNOWN_SHARE = 0.95;

/** The part of the data/lemma/ tables the check reads. An adapter loads them. */
export interface CoverageTables {
  /** Keyed by lemma. */
  lemmas: ReadonlyMap<
    string,
    { readonly pos: readonly string[]; readonly perMillion?: number; readonly plurals?: readonly string[] }
  >;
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

/** For each listed plural, the nouns it is the plural of: "Brüder" is also a base word of its own. */
const pluralTables = new WeakMap<CoverageTables, Map<string, string[]>>();
function singularsOf(word: string, tables: CoverageTables): readonly string[] {
  let plurals = pluralTables.get(tables);
  if (!plurals) {
    plurals = new Map();
    for (const [noun, entry] of tables.lemmas) {
      for (const plural of entry.plurals ?? []) plurals.set(plural, [...(plurals.get(plural) ?? []), noun]);
    }
    pluralTables.set(tables, plurals);
  }
  return plurals.get(word) ?? [];
}

/** A single capital letter names a task or a person ("Aufgabe B"), so it is no word to judge. */
const LETTER = /^\p{Lu}$/u;

/** Sentences of clauses of word tokens. Digits and punctuation are dropped. */
function tokenize(text: string): string[][][] {
  return text
    .replace(INNER_STOP, " ")
    .split(/[.!?:;…\n]+/u)
    .map((sentence) =>
      sentence
        .split(CLAUSE_PUNCTUATION)
        .map((clause): string[] => (clause.match(/_{2,}|\p{L}+(?:-\p{L}+)*/gu) ?? []).map((w) => (w.startsWith("_") ? BLANK : w)))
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
 * joined verb. A form whose
 * base word the sentence does not settle counts as known only when every plausible one is known. Closed-class words get no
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
    // Positions in the sentence: of a split verb, the joined verbs; of its prefix, that verb.
    const joined = new Map<number, string[]>();
    const prefixOf = new Map<number, number>();
    for (const split of splitVerbs(clauses, (word, first) => candidates(word, tables, first), known, tables)) {
      joined.set(split.verb, split.lemmas);
      prefixOf.set(split.prefix, position + split.verb);
    }
    position += sentence.length;

    const clauseOf = clauses.flatMap((clause) => clause.map(() => clause));
    sentence.forEach((token, i) => {
      if (token === BLANK || LETTER.test(token)) return;
      const joinedTo = prefixOf.get(i);
      if (joinedTo !== undefined) {
        onWord?.({ known: false, counted: false, joinedTo });
        return;
      }
      const verb = joined.get(i);
      const all = candidates(token, tables, i === 0);
      const place = { word: token, startsSentence: i === 0, before: sentence[i - 1], clause: clauseOf[i]! };
      let families = readings(all, place, tables);
      if (verb) {
        // The joined verbs of the plausible bare ones: "führt ... aus" is ausführen.
        const bare = families.flat();
        const plausible = verb.filter((l) => bare.some((b) => l.endsWith(b)));
        families = (plausible.length > 0 ? plausible : verb).map((l) => [l]);
      }
      const lemmas = verb ?? all;
      // A listed plural of a known noun is that noun: "Brüder" is also a base word of its own. Only a
      // capital word is a noun, so "ich" is not taken for a plural of "das Ich".
      const pluralOfKnown = (word: string) =>
        isCapitalised(word) && singularsOf(word, tables).some((noun) => noun !== word && known.has(noun));
      const has = (lemma: string) => known.has(lemma) || pluralOfKnown(lemma);
      const settled =
        (families.length > 0 && families.every((family) => family.some(has))) ||
        (!verb && families.flat().every(isCapitalised) && pluralOfKnown(token));
      // A taught word the tables do not file the form under still counts as written.
      const asWritten = (word: string) => known.has(word) && !all.includes(word);
      const isKnown = verb
        ? settled
        : settled ||
          asWritten(token) ||
          asWritten(lower(token)) ||
          isFormOfClosedWord(token, lemmas, known, tables) ||
          isKnownWithEnding(token, lemmas, known, tables);
      const looksLikeName = !isKnown && lemmas.length === 0 && isCapitalised(token) && !endsInNoun(token, tables);
      if (looksLikeName && (declaredNames?.has(token) ?? true)) {
        names.push(token);
        onWord?.({ known: false, counted: false });
        return;
      }

      tokenCount++;
      // The one to name: of the first family the learner lacks, else the first known.
      const open = families.find((family) => !family.some((l) => known.has(l))) ?? families[0];
      const lemma = open?.[0] ?? lemmas[0] ?? token;
      onWord?.({ known: isKnown, lemma, counted: true });
      if (isKnown) {
        knownCount++;
        return;
      }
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

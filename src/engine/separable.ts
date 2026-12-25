// When a word at the end of a clause is the prefix of a verb earlier in it: "Ich rufe dich an."
// The one place for this rule; coverage and tapping a word both use it (ADR 0007).
// scripts/lib/lemma.mjs repeats it, and the parity test holds the two together.
import type { CoverageTables } from "./coverage";

export const SEPARABLE_PREFIXES = new Set([
  "ab", "an", "auf", "aus", "auseinander", "bei", "ein", "fest", "her", "hin", "los", "mit", "nach", "statt",
  "teil", "um", "vor", "weg", "weiter", "zu", "zurück", "zusammen", "vorbei", "heraus", "herein", "hinaus",
  "hinein", "herunter", "hinunter", "kennen", "spazieren", "fern", "frei", "hoch", "rein", "raus",
]);

/** Punctuation that ends a clause. A sentence end does too. */
export const CLAUSE_PUNCTUATION = /[,()–—]|(?<=\s)-(?=\s)/u;
/** These start a new clause without a comma. */
const JOINERS = new Set(["und", "oder", "aber", "sondern", "denn"]);
/** No preposition stands right before these, so "sieht besser aus als ich" has a prefix. */
const COMPARISONS = new Set(["als", "wie"]);

const lower = (word: string) => word.toLocaleLowerCase("de");

/**
 * Whether the word at `i` of a clause stands where a split prefix does: at its end, before "als"
 * or "wie", or before "und" and the like. Not where two prepositions are joined ("vor und nach
 * der Arbeit"). Anything else after it ("an um acht") leaves it unsure, so it is not a prefix.
 */
export function endsClause(clause: readonly string[], i: number, isPreposition: (word: string) => boolean): boolean {
  const next = clause[i + 1];
  if (next === undefined || COMPARISONS.has(next)) return true;
  return JOINERS.has(next) && !isPreposition(clause[i + 2] ?? "");
}

const hasPos = (lemma: string, pos: string, tables: CoverageTables) => tables.lemmas.get(lemma)?.pos.includes(pos) ?? false;

export interface SplitVerb {
  /** Positions in the clause. */
  verb: number;
  prefix: number;
  lemma: string;
}

/**
 * The split verbs of one clause. The verb is the first word before the prefix that the prefix
 * makes a verb of the tables with. A capital inside a sentence marks a noun, and a word that may
 * be "sein" the possessive or another small word is passed over: neither is guessed to be a verb.
 */
export function splitVerbs(
  clause: readonly string[],
  lemmasOf: (i: number) => readonly string[],
  startsSentence: boolean,
  isClosedClass: (lemma: string) => boolean,
  /** A verb the learner knows counts even where the tables lack it (zufrieren). */
  known: ReadonlySet<string>,
  tables: CoverageTables,
): SplitVerb[] {
  const found: SplitVerb[] = [];
  let from = 0;
  clause.forEach((word, i) => {
    if (JOINERS.has(word)) from = i + 1;
    if (!SEPARABLE_PREFIXES.has(word) || !endsClause(clause, i, (w) => hasPos(w, "prep", tables))) return;
    for (let v = from; v < i; v++) {
      const written = clause[v]!;
      if (written !== lower(written) && !(v === 0 && startsSentence)) continue;
      const lemmas = lemmasOf(v);
      if (lemmas.some(isClosedClass)) continue;
      const lemma = lemmas.map((l) => word + l).find(
        (joined) => hasPos(joined, "verb", tables) || (!tables.lemmas.has(joined) && known.has(joined)),
      );
      if (lemma) {
        found.push({ verb: v, prefix: i, lemma });
        return;
      }
    }
  });
  return found;
}

/** "zuzumachen" is zumachen: an infinitive with "zu" inside. The tables lack many of these, so the
 * verb after the "zu" is enough. */
export function verbWithZu(word: string, tables: CoverageTables): string | undefined {
  for (const prefix of SEPARABLE_PREFIXES) {
    if (!word.startsWith(`${prefix}zu`)) continue;
    const rest = word.slice(prefix.length + 2);
    if (hasPos(rest, "verb", tables) || hasPos(prefix + rest, "verb", tables)) return prefix + rest;
  }
  return undefined;
}

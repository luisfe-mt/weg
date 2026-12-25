// When a word at the end of a clause is the prefix of a verb earlier in it: "Ich rufe dich an."
// The one place for this rule; coverage and tapping a word both use it (ADR 0007).
// scripts/lib/lemma.mjs repeats it, and the parity test holds the two together.
import type { CoverageTables } from "./coverage";

export const SEPARABLE_PREFIXES = new Set([
  "ab", "an", "auf", "aus", "auseinander", "bei", "ein", "fest", "her", "hin", "los", "mit", "nach", "statt",
  "teil", "um", "vor", "weg", "weiter", "zu", "zurück", "zusammen", "vorbei", "heraus", "herein", "hinaus",
  "hinein", "herunter", "hinunter", "kennen", "spazieren", "fern", "frei", "hoch", "rein", "raus",
  // Each is the prefix of a verb the curriculum teaches.
  "fort", "dar", "durch", "sicher", "weh", "unter", "wieder", "hervor", "voraus", "voran", "entgegen", "gegenüber",
  "krank", "bekannt", "wahr",
]);

/** Punctuation that ends a clause. A sentence end does too. */
export const CLAUSE_PUNCTUATION = /[,()–—]|(?<=\s)-(?=\s)/u;
/** These start a new clause without a comma. */
const JOINERS = new Set(["und", "oder", "aber", "sondern", "denn"]);
/** No preposition stands right before these, so "sieht besser aus als ich" has a prefix. */
const COMPARISONS = new Set(["als", "wie"]);

/** After these a verb at the end belongs to a subordinate clause, which takes no split prefix. */
const SUBORDINATORS = new Set([
  "dass", "weil", "wenn", "ob", "als", "wie", "obwohl", "damit", "nachdem", "bevor", "ehe", "während", "bis", "seit",
  "seitdem", "sobald", "solange", "falls", "indem", "sodass", "da", "was", "wer", "wo", "wann", "warum", "welche",
  "welcher", "welches", "der", "die", "das", "den", "dem", "dessen", "deren", "denen", "ohne", "um", "anstatt", "statt",
]);
/** Forms of "sein": a finite verb, though the tables file them with the possessive too. */
const SEIN = new Set(["ist", "bin", "bist", "sind", "seid", "war", "warst", "waren", "wart", "sei", "wäre", "wären"]);
// A word filed with one of these is never guessed to be a verb ("sein", "sieben", "schnell").
const NOT_VERB_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "num", "adj", "adv"]);
/** Set phrases whose last or first word looks like a prefix. */
const PHRASES = [
  "nach wie vor", "von klein auf", "ab und zu", "ab und an", "nach und nach", "auf und ab", "hin und her",
  "hin und wieder", "ein und aus", "an und aus", "vor und zurück", "durch und durch",
].map((phrase) => ` ${phrase} `);

/** Stands for a blank ("___") in a clause: a word is missing there, so nothing ends before it. */
export const BLANK = "_";
/** After a lone noun these are a call, not a split verb: "Licht aus!", "Augen zu!". */
const CALLS = new Set(["aus", "an", "auf", "ab", "zu"]);

const lower = (word: string) => word.toLocaleLowerCase("de");

/**
 * Whether the word at `i` of a clause stands where a split prefix does: at its end, before "als"
 * or "wie", or before "und" and the like. Not where two prepositions are joined ("vor und nach
 * der Arbeit"), not in a set phrase, and not the "aus" or "an" that closes a "von". Anything else
 * after it ("an um acht", a blank) leaves it unsure, so it is not a prefix.
 */
function endsClause(clause: readonly string[], i: number, afterComma: boolean, tables: CoverageTables): boolean {
  const word = clause[i]!;
  const lone = afterComma && clause.length === 2 && i === 1 && clause[0] !== lower(clause[0]!);
  if (lone && CALLS.has(word)) return false;
  const around = [clause.slice(Math.max(0, i - 2), i + 1), clause.slice(i, i + 3)].map((w) => ` ${w.join(" ")} `);
  if (PHRASES.some((phrase) => around.includes(phrase))) return false;
  if ((word === "aus" || word === "an") && clause.slice(0, i).some((w) => lower(w) === "von")) return false;
  const next = clause[i + 1];
  if (next === undefined || COMPARISONS.has(next)) return true;
  if (!JOINERS.has(next)) return false;
  // "um neun auf und um sechs zu": the second half has its own prefix, so these two are no pair.
  const ownHalf = hasPos(clause[i + 3] ?? "", "num", tables) && SEPARABLE_PREFIXES.has(clause.at(-1)!);
  return ownHalf || !hasPos(clause[i + 2] ?? "", "prep", tables);
}

const hasPos = (lemma: string, pos: string, tables: CoverageTables) => tables.lemmas.get(lemma)?.pos.includes(pos) ?? false;

export interface SplitVerb {
  /** Positions among the words of the sentence. */
  verb: number;
  prefix: number;
  /** Every joined verb the word may be, at least one. */
  lemmas: string[];
}

/**
 * The split verbs of a sentence, given as its clauses between commas, brackets and dashes.
 *
 * The verb is looked for in the words before the prefix, back to the last "und", comma and the
 * like. Only where those hold no verb does the search go further back, over subordinate clauses,
 * so "Er lädt Anna und Paul ein" is einladen and "Er kocht und räumt auf" is aufräumen.
 */
export function splitVerbs(
  clauses: readonly (readonly string[])[],
  lemmasOf: (word: string, startsSentence: boolean) => readonly string[],
  /** A verb the learner knows counts even where the tables lack it (zufrieren). */
  known: ReadonlySet<string>,
  tables: CoverageTables,
): SplitVerb[] {
  const words = clauses.flat();
  const lemmas = words.map((word, i) => lemmasOf(word, i === 0));
  // A capital inside a sentence marks a noun.
  const mayBeVerb = (i: number) =>
    (i === 0 || words[i] === lower(words[i]!)) &&
    !lemmas[i]!.some((l) => tables.lemmas.get(l)?.pos.some((pos) => NOT_VERB_POS.has(pos)));
  const isVerbForm = (i: number) =>
    SEIN.has(lower(words[i]!)) || (mayBeVerb(i) && lemmas[i]!.some((l) => hasPos(l, "verb", tables)));
  const isVerb = (l: string) => hasPos(l, "verb", tables) || (!tables.lemmas.has(l) && known.has(l));

  const segments: { from: number; to: number }[] = [];
  const prefixes: { at: number; segment: number }[] = [];
  let start = 0;
  for (const [c, clause] of clauses.entries()) {
    clause.forEach((word, i) => {
      if (i === 0 || JOINERS.has(word)) segments.push({ from: start + i, to: start + i + 1 });
      else segments.at(-1)!.to = start + i + 1;
      if (SEPARABLE_PREFIXES.has(word) && endsClause(clause, i, c > 0, tables)) {
        prefixes.push({ at: start + i, segment: segments.length - 1 });
      }
    });
    start += clause.length;
  }

  const found: SplitVerb[] = [];
  for (const { at, segment } of prefixes) {
    for (let s = segment; s >= 0; s--) {
      const { from } = segments[s]!;
      const to = s === segment ? at : segments[s]!.to;
      if (s !== segment) {
        // An earlier part that has its own prefix is done with.
        if (prefixes.some((p) => p.segment === s)) break;
        const opener = [from, from + 1].some((i) => i < to && SUBORDINATORS.has(lower(words[i]!)));
        if (s > 0 && opener && isVerbForm(to - 1)) continue;
      }
      let verbHere = false;
      for (let v = from; v < to; v++) {
        verbHere ||= isVerbForm(v);
        if (!mayBeVerb(v)) continue;
        // "stellen" is its own verb, though the tables also file it under "stehen".
        const written = lower(words[v]!);
        const own = hasPos(written, "verb", tables) && isVerb(words[at] + written);
        const joined = (own ? [written] : lemmas[v]!).map((l) => words[at] + l).filter(isVerb);
        if (joined.length === 0) continue;
        found.push({ verb: v, prefix: at, lemmas: joined });
        verbHere = true;
        break;
      }
      if (verbHere) break;
    }
  }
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

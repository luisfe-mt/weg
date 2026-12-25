// Word form -> base word lookup over the tables in data/lemma/ (ADR 0007).
// Pure functions over loaded tables, so the app's coverage engine can follow
// the same rules in TypeScript: the tables are the contract, not this file.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "lemma");

/** A lemma the frequency list does not hold gets this rank in a vocabulary item. */
export const UNRANKED = 15001;

// Prefixes a separable verb leaves at the end of the clause: "Ich rufe dich an."
const SEPARABLE_PREFIXES = new Set([
  "ab", "an", "auf", "aus", "auseinander", "bei", "ein", "fest", "her", "hin", "los", "mit", "nach", "statt", "teil",
  "um", "vor", "weg", "weiter", "zu", "zurück", "zusammen", "vorbei", "heraus", "herein", "hinaus",
  "hinein", "herunter", "hinunter", "kennen", "spazieren", "statt", "fern", "frei", "hoch", "rein", "raus",
]);
// Endings tried on a taught word Wiktionary has no table for (a new compound). When the tables do
// know the longer word, see isKnownWithEnding.
const ENDINGS = ["ern", "en", "es", "er", "se", "e", "n", "s"];
// Never put an ending on these: it turns a small word into a hard one ("sich" into "sicher",
// "ob" into "oben"). Their own forms are in the table.
const CLOSED_CLASS_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "intj"]);

const lower = (w) => w.toLocaleLowerCase("de");
const isCapitalised = (w) => w[0] !== lower(w[0]);

export function parseFrequency(tsv) {
  const lemmas = new Map();
  for (const line of tsv.split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const [rank, lemma, perMillion, pos, genders, plurals] = line.split("\t");
    lemmas.set(lemma, {
      rank: Number(rank),
      perMillion: Number(perMillion),
      pos: pos.split(","),
      genders: genders ? genders.split(",") : [],
      plurals: plurals ? plurals.split(",") : [],
    });
  }
  return lemmas;
}

export function parseForms(tsv) {
  const forms = new Map();
  for (const line of tsv.split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const [form, lemmas] = line.split("\t");
    forms.set(form, lemmas.split("|"));
  }
  return forms;
}

export function loadLemmaData(dir = dataDir) {
  return {
    lemmas: parseFrequency(readFileSync(path.join(dir, "de-frequency.tsv"), "utf8")),
    forms: parseForms(readFileSync(path.join(dir, "de-forms.tsv"), "utf8")),
  };
}

// The split-verb rule repeats src/engine/separable.ts.
const JOINERS = new Set(["und", "oder", "aber", "sondern", "denn"]);
const COMPARISONS = new Set(["als", "wie"]);
const hasPos = (lemma, pos, data) => data.lemmas.get(lemma)?.pos.includes(pos) ?? false;

/** Splits German text into sentences of clauses of word tokens. Digits and punctuation are dropped. */
function clausesOf(text) {
  return text
    .split(/[.!?:;…\n]+|_{2,}/u)
    .map((s) =>
      s
        .split(/[,()–—]|(?<=\s)-(?=\s)/u)
        .map((c) => c.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [])
        .filter((c) => c.length > 0),
    )
    .filter((s) => s.length > 0);
}

/** Splits German text into sentences of word tokens. */
export function tokenize(text) {
  return clausesOf(text).map((s) => s.flat());
}

/** Position of each split verb in the sentence and of its prefix. */
function splitVerbs(clauses, known, data) {
  const joined = new Map();
  const prefixes = new Set();
  let start = 0;
  for (const clause of clauses) {
    let from = 0;
    clause.forEach((word, i) => {
      if (JOINERS.has(word)) from = i + 1;
      const next = clause[i + 1];
      const ends =
        next === undefined || COMPARISONS.has(next) || (JOINERS.has(next) && !hasPos(clause[i + 2] ?? "", "prep", data));
      if (!SEPARABLE_PREFIXES.has(word) || !ends) return;
      for (let v = from; v < i; v++) {
        const written = clause[v];
        if (written !== lower(written) && start + v !== 0) continue;
        const cands = candidates(written, data, { sentenceInitial: start + v === 0 });
        if (cands.some((c) => isClosedClass(c, data))) continue;
        const verb = cands.map((c) => word + c).find((c) => hasPos(c, "verb", data) || (!data.lemmas.has(c) && known.has(c)));
        if (verb) {
          joined.set(start + v, verb);
          prefixes.add(start + i);
          return;
        }
      }
    });
    start += clause.length;
  }
  return { joined, prefixes };
}

/**
 * Base words a token may belong to. The forms table lists a form's lemmas in
 * full (itself included when it is one); a word absent from it is a lemma or unknown.
 * At the start of a sentence the capital tells nothing, so both spellings count.
 */
export function candidates(token, data, { sentenceInitial = false } = {}) {
  const exact = data.forms.get(token) ?? (data.lemmas.has(token) ? [token] : []);
  const low = lower(token);
  const down = data.forms.get(low) ?? (data.lemmas.has(low) ? [low] : []);
  const found =
    !isCapitalised(token) || (exact.length > 0 && !sentenceInitial) ? exact : [...new Set([...exact, ...down])];
  if (found.length > 0) return found;
  // "zuzumachen" is zumachen.
  for (const prefix of SEPARABLE_PREFIXES) {
    const rest = low.slice(prefix.length + 2);
    if (low.startsWith(`${prefix}zu`) && (hasPos(rest, "verb", data) || hasPos(prefix + rest, "verb", data)))
      return [prefix + rest];
  }
  return [];
}

/** Rank of a vocabulary lemma, or UNRANKED. "Sie" falls back to "sie". */
export function rankOf(lemma, data) {
  return (data.lemmas.get(lemma) ?? data.lemmas.get(lower(lemma)))?.rank ?? UNRANKED;
}

/**
 * Share of the word tokens of `text` whose base word is in `known` (a Set of lemmas).
 * Returns the unknown words too. A capitalised word no table knows is taken
 * for a name and left out of the count, unless it ends in a known noun
 * (Semesterticket), which makes it an untaught compound.
 */
export function coverage(text, known, data) {
  const result = { tokens: 0, knownTokens: 0, unknown: [], names: [] };
  for (const clauses of clausesOf(text)) {
    const { joined, prefixes } = splitVerbs(clauses, known, data);
    clauses.flat().forEach((token, i) => {
      if (prefixes.has(i)) return;
      const verb = joined.get(i);
      const cands = verb ? [verb] : candidates(token, data, { sentenceInitial: i === 0 });
      const low = lower(token);
      const isKnown = verb
        ? known.has(verb)
        : known.has(token) ||
          known.has(low) ||
          cands.some((c) => known.has(c)) ||
          isFormOfClosedWord(token, cands, known, data) ||
          isKnownWithEnding(token, cands, known, data);
      if (!isKnown && cands.length === 0 && isCapitalised(token) && !endsInNoun(token, data)) {
        result.names.push(token);
        return;
      }
      result.tokens++;
      if (isKnown) result.knownTokens++;
      else result.unknown.push(cands[0] ?? token);
    });
  }
  return result;
}

const isClosedClass = (word, data) => data.lemmas.get(word)?.pos.some((pos) => CLOSED_CLASS_POS.has(pos)) ?? false;

/** The tables file "etlichen" under "etlich", not under the taught pronoun "etliche". */
function isFormOfClosedWord(token, cands, known, data) {
  // Not the bare stem itself: "einig" (agreed) is not the pronoun "einige".
  return cands.some((c) => c !== lower(token) && known.has(`${c}e`) && isClosedClass(`${c}e`, data));
}

/**
 * Whether `token` is a `known` word plus ending, as a taught word the tables lack would be.
 * A token the tables know under `cands` must also be filed with the known word: "Lehrern" and
 * "Lehrer" are both under "lehren", but "Politiker" is not under "Politik". A known word that is
 * nowhere in the tables ("Hausaufgabe") cannot be compared, so the ending counts.
 */
function isKnownWithEnding(token, cands, known, data) {
  return ENDINGS.some((ending) => {
    const stem = token.slice(0, -ending.length);
    if (!token.endsWith(ending) || !known.has(stem) || isClosedClass(stem, data)) return false;
    // A base word stands for itself only: "schon" is also listed as a form of the verb "schonen".
    const bases = data.lemmas.has(stem) ? [stem] : (data.forms.get(stem) ?? []);
    return cands.length === 0 || bases.length === 0 || cands.some((c) => bases.includes(c));
  });
}

function endsInNoun(token, data) {
  for (let cut = 3; cut <= token.length - 5; cut++) {
    const tail = token[cut].toLocaleUpperCase("de") + token.slice(cut + 1);
    if (data.lemmas.get(tail)?.pos.includes("noun")) return true;
  }
  return false;
}

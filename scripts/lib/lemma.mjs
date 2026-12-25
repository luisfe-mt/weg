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
  "fort", "dar", "durch", "sicher", "weh", "unter", "wieder", "hervor", "voraus", "voran", "entgegen", "gegenüber",
  "krank", "bekannt", "wahr",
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

// The split-verb rule repeats src/engine/separable.ts, which explains it.
const JOINERS = new Set(["und", "oder", "aber", "sondern", "denn"]);
const COMPARISONS = new Set(["als", "wie"]);
const SUBORDINATORS = new Set([
  "dass", "weil", "wenn", "ob", "als", "wie", "obwohl", "damit", "nachdem", "bevor", "ehe", "während", "bis", "seit",
  "seitdem", "sobald", "solange", "falls", "indem", "sodass", "da", "was", "wer", "wo", "wann", "warum", "welche",
  "welcher", "welches", "der", "die", "das", "den", "dem", "dessen", "deren", "denen", "ohne", "um", "anstatt", "statt",
]);
const SEIN = new Set(["ist", "bin", "bist", "sind", "seid", "war", "warst", "waren", "wart", "sei", "wäre", "wären"]);
const NOT_VERB_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "num", "adj", "adv"]);
const PHRASES = [
  "nach wie vor", "von klein auf", "ab und zu", "ab und an", "nach und nach", "auf und ab", "hin und her",
  "hin und wieder", "ein und aus", "an und aus", "vor und zurück", "durch und durch",
].map((phrase) => ` ${phrase} `);
const CALLS = new Set(["aus", "an", "auf", "ab", "zu"]);
// The stops of src/engine/stops.ts.
const AFTER_AN_ORDINAL = [
  "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November",
  "Dezember", "Stock", "Etage", "Obergeschoss", "Jahrhundert", "Klasse", "Semester", "Lebensjahr", "Platz", "Advent",
  "Weltkrieg",
].join("|");
const INNER_STOP = new RegExp(
  [
    "(?<=\\d)\\.(?=\\d)",
    "(?<=\\d)(?<!(?<!\\p{L})[Uu]m \\d{1,2})\\.(?=\\s+Mal(?!\\p{L}))",
    "(?<=(?<!\\p{L})(?:usw|etc))\\.(?=\\s+\\p{Ll})",
    `(?<=\\d)\\.(?=\\s+(?:(?:${AFTER_AN_ORDINAL})(?!\\p{L})|\\p{Ll}))`,
    "(?<=(?<!\\p{L})(?:Dr|Prof|Nr|Hr|Fr|Str|St|ca|bzw|vgl|inkl|evtl|ggf|Mio|sog))\\.",
    "(?<=(?<!\\p{L})[zduo])\\.(?=\\s*(?:B|h|a|Ä)\\.)",
    "(?<=(?<!\\p{L})[zduo]\\.\\s?(?:B|h|a|Ä))\\.",
  ].join("|"),
  "gu",
);
const hasPos = (lemma, pos, data) => data.lemmas.get(lemma)?.pos.includes(pos) ?? false;

/** Splits German text into sentences of clauses of word tokens. Digits and punctuation are dropped. */
function clausesOf(text) {
  return text
    .replace(INNER_STOP, " ")
    .split(/[.!?:;…\n]+/u)
    .map((s) =>
      s
        .split(/[,()–—]|(?<=\s)-(?=\s)/u)
        .map((c) => (c.match(/_{2,}|\p{L}+(?:-\p{L}+)*/gu) ?? []).map((w) => (w.startsWith("_") ? "_" : w)))
        .filter((c) => c.length > 0),
    )
    .filter((s) => s.length > 0);
}

const pluralTables = new WeakMap();
function singularsOf(word, data) {
  let plurals = pluralTables.get(data);
  if (!plurals) {
    plurals = new Map();
    for (const [noun, entry] of data.lemmas) {
      for (const plural of entry.plurals ?? []) plurals.set(plural, [...(plurals.get(plural) ?? []), noun]);
    }
    pluralTables.set(data, plurals);
  }
  return plurals.get(word) ?? [];
}

/** A single capital letter names a task or a person ("Aufgabe B"). */
const LETTER = /^\p{Lu}$/u;

/** Splits German text into sentences of word tokens. */
export function tokenize(text) {
  return clausesOf(text).map((s) => s.flat().filter((w) => w !== "_"));
}

/** Position of each split verb in the sentence, and of the prefixes it took. */
function splitVerbs(clauses, known, data) {
  const words = clauses.flat();
  const lemmas = words.map((word, i) => candidates(word, data, { sentenceInitial: i === 0 }));
  const mayBeVerb = (i) =>
    (i === 0 || words[i] === lower(words[i])) &&
    !lemmas[i].some((l) => data.lemmas.get(l)?.pos.some((pos) => NOT_VERB_POS.has(pos)));
  const isVerbForm = (i) =>
    SEIN.has(lower(words[i])) || (mayBeVerb(i) && lemmas[i].some((l) => hasPos(l, "verb", data)));
  const isVerb = (l) => hasPos(l, "verb", data) || (!data.lemmas.has(l) && known.has(l));

  const segments = [];
  const found = [];
  let start = 0;
  for (const [c, clause] of clauses.entries()) {
    clause.forEach((word, i) => {
      if (i === 0 || JOINERS.has(word)) segments.push({ from: start + i, to: start + i + 1 });
      else segments.at(-1).to = start + i + 1;
      const around = [clause.slice(Math.max(0, i - 2), i + 1), clause.slice(i, i + 3)].map((w) => ` ${w.join(" ")} `);
      const next = clause[i + 1];
      const lone = c > 0 && clause.length === 2 && i === 1 && clause[0] !== lower(clause[0]);
      const ownHalf = hasPos(clause[i + 3] ?? "", "num", data) && SEPARABLE_PREFIXES.has(clause.at(-1));
      const ends =
        !(lone && CALLS.has(word)) &&
        !PHRASES.some((phrase) => around.includes(phrase)) &&
        !((word === "aus" || word === "an") && clause.slice(0, i).some((w) => lower(w) === "von")) &&
        (next === undefined ||
          COMPARISONS.has(next) ||
          (JOINERS.has(next) && (ownHalf || !hasPos(clause[i + 2] ?? "", "prep", data))));
      if (SEPARABLE_PREFIXES.has(word) && ends) found.push({ at: start + i, segment: segments.length - 1 });
    });
    start += clause.length;
  }

  const joined = new Map();
  const prefixes = new Set();
  for (const { at, segment } of found) {
    for (let s = segment; s >= 0; s--) {
      const { from } = segments[s];
      const to = s === segment ? at : segments[s].to;
      if (s !== segment) {
        if (found.some((p) => p.segment === s)) break;
        const opener = [from, from + 1].some((i) => i < to && SUBORDINATORS.has(lower(words[i])));
        if (s > 0 && opener && isVerbForm(to - 1)) continue;
      }
      let verbHere = false;
      for (let v = from; v < to; v++) {
        verbHere ||= isVerbForm(v);
        if (!mayBeVerb(v)) continue;
        const written = lower(words[v]);
        const own = hasPos(written, "verb", data) && isVerb(words[at] + written);
        const verbs = (own ? [written] : lemmas[v]).map((l) => words[at] + l).filter(isVerb);
        if (verbs.length === 0) continue;
        joined.set(v, verbs);
        prefixes.add(at);
        verbHere = true;
        break;
      }
      if (verbHere) break;
    }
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

// The rule of src/engine/readings.ts.
const STRAY_SHARE = 0.05;
const SMALL_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction"]);
const SUBJECTS = new Set(["ich", "du", "er", "es", "wir", "man"]);
const HELPERS = new Set([
  "habe", "hast", "hat", "haben", "habt", "hatte", "hattest", "hatten", "hattet", "bin", "bist", "ist", "sind", "seid",
  "war", "warst", "waren", "wart", "sein", "werde", "wirst", "wird", "werden", "werdet", "wurde", "wurden", "worden",
]);
const stem = (lemma) => lower(lemma).replace(/(?<=.{3})in$/u, "").replace(/(?<=.{3})(en|er|es|em|e|n)$/u, "");

function readings(lemmas, place, data) {
  const pos = (l) => data.lemmas.get(l)?.pos ?? [];
  const small = (l) => pos(l).some((p) => SMALL_POS.has(p));
  const often = (l) => data.lemmas.get(l)?.perMillion ?? 0;
  const narrow = (from, keep) => {
    const kept = from.filter(keep);
    return kept.length > 0 ? kept : [...from];
  };

  let found = [...lemmas];
  const written = lower(place.word);
  // A participle is listed again as an adjective ("geändert", "erhoben"): one family with its verb.
  const verb = found.find((l) => pos(l).includes("verb"));
  const familyOf = (lemma) =>
    verb && pos(lemma).some((p) => p === "adj" || p === "adv") && /(t|en|end)$/u.test(lemma) ? stem(verb) : stem(lemma);
  // "Du", "Dich" and "das" are the small word, whatever else the capital is filed under.
  const plain = data.forms.get(written) ?? [];
  if (plain.length === 1 && pos(plain[0]).some((p) => p === "pron" || p === "det")) {
    return [[plain[0], ...lemmas.filter((l) => l !== plain[0] && lower(l) === lower(plain[0]))]];
  }
  // "damit" and "wofür" are accepted through their preposition until they are taught.
  const joined = /^(da|dar|wo|wor|hier)/u.exec(written)?.[0];
  if (joined && lemmas.some((l) => pos(l).includes("prep") && written.endsWith(l))) return [[...lemmas].sort((a, b) => Number(b === written) - Number(a === written))];
  // A form that is only a particle ("am") goes with any of its base words.
  if (pos(written).join() === "particle") return [[...lemmas]];
  if (!place.startsSentence) found = narrow(found, (l) => isCapitalised(l) === isCapitalised(place.word));
  // At the start of a sentence "Ich" or "Er" is the small word, not the noun.
  else if (found.some((l) => !isCapitalised(l) && (small(l) || pos(l).includes("adv")))) {
    found = narrow(found, (l) => !(isCapitalised(l) && pos(l).includes("noun")));
  }
  const most = Math.max(...found.map(often));
  const itself = (l) =>
    (l === place.word || l === lower(place.word)) && (small(l) || pos(l).includes("adv"));
  found = narrow(found, (l) => itself(l) || often(l) >= most * STRAY_SHARE);

  const participle = written.startsWith("ge") && place.clause.some((w) => HELPERS.has(lower(w)));
  const own = found.filter(
    (l) =>
      (l === place.word && pos(l).includes("noun")) ||
      ((l === written || l === place.word) && (small(l) || pos(l).includes("verb") || pos(l).includes("adv"))),
  );
  if (own.length > 0 && !participle) found = narrow(found, (l) => own.some((o) => stem(o) === stem(l)));

  const before = place.before === undefined ? "" : lower(place.before);
  if (SUBJECTS.has(before)) found = narrow(found, (l) => pos(l).includes("verb"));
  // Between verbs: "führt" is "führen", not "fahren" with another vowel; "fällt" is "fallen".
  if (!participle && found.length > 1 && found.every((l) => pos(l).includes("verb"))) {
    const plainly = (text) => text.normalize("NFD").replace(/\u0308/gu, "");
    const top = found.reduce((best, l) => (often(l) > often(best) ? l : best), found[0]);
    const starting = found.filter((l) => written.startsWith(stem(l)));
    const main = plainly(written).startsWith(plainly(stem(top)));
    const rare = Math.max(0, ...starting.map(often)) < often(top) * 0.2;
    found = main || rare ? [top] : narrow(found, (l) => starting.includes(l));
  }

  const families = new Map();
  for (const lemma of found) families.set(familyOf(lemma), []);
  // A word with a small letter counts for its family though narrowed away: "das Schreiben" is "schreiben".
  // The first one listed is named: of those left, the word as written, but a participle's verb.
  const asWritten = (l) => (l === place.word && !isCapitalised(l) && familyOf(l) === stem(l) ? 0 : found.includes(l) ? 1 : 2);
  for (const lemma of [...lemmas].sort((a, b) => asWritten(a) - asWritten(b))) {
    if (found.includes(lemma) || (!isCapitalised(lemma) && often(lemma) >= most * STRAY_SHARE)) families.get(familyOf(lemma))?.push(lemma);
  }
  return [...families.values()];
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
    const sentence = clauses.flat();
    const clauseOf = clauses.flatMap((clause) => clause.map(() => clause));
    sentence.forEach((token, i) => {
      if (token === "_" || LETTER.test(token) || prefixes.has(i)) return;
      const verb = joined.get(i);
      const all = candidates(token, data, { sentenceInitial: i === 0 });
      const place = { word: token, startsSentence: i === 0, before: sentence[i - 1], clause: clauseOf[i] };
      let families = readings(all, place, data);
      if (verb) {
        const bare = families.flat();
        const plausible = verb.filter((l) => bare.some((b) => l.endsWith(b)));
        families = (plausible.length > 0 ? plausible : verb).map((l) => [l]);
      }
      const cands = verb ?? all;
      // A listed plural of a known noun is that noun: "Brüder" is also a base word of its own. Only a
      // capital word is a noun, so "ich" is not taken for a plural of "das Ich".
      const pluralOfKnown = (word) =>
        isCapitalised(word) && singularsOf(word, data).some((noun) => noun !== word && known.has(noun));
      const has = (lemma) => known.has(lemma) || pluralOfKnown(lemma);
      const settled =
        (families.length > 0 && families.every((family) => family.some(has))) ||
        (!verb && families.flat().every(isCapitalised) && pluralOfKnown(token));
      const asWritten = (word) => known.has(word) && !all.includes(word);
      const low = lower(token);
      const isKnown = verb
        ? settled
        : settled ||
          asWritten(token) ||
          asWritten(low) ||
          isFormOfClosedWord(token, cands, known, data) ||
          isKnownWithEnding(token, cands, known, data);
      if (!isKnown && cands.length === 0 && isCapitalised(token) && !endsInNoun(token, data)) {
        result.names.push(token);
        return;
      }
      result.tokens++;
      if (isKnown) result.knownTokens++;
      else {
        const open = families.find((family) => !family.some((c) => known.has(c))) ?? families[0];
        result.unknown.push(open?.[0] ?? cands[0] ?? token);
      }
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

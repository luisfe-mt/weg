// Pronunciations in data/lemma/de-ipa.tsv (ADR 0007): how the table is sliced from
// Wiktionary and how a vocabulary item is looked up in it. No IPA is ever written,
// edited or guessed here: every string shown is one the source lists.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const table = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "lemma", "de-ipa.tsv");

export const IPA_HEADER = "lemma\tpos\tgenders\tentry\tipa\tlabel";

const GENDERS = { masculine: "m", feminine: "f", neuter: "n" };
const ARTICLE_GENDER = { der: "m", die: "f", das: "n" };
// Parts of speech of Wiktionary that may hold a curriculum part of speech, best first.
// The first group with an entry wins. A phrase is matched by its spelling alone.
const POS = {
  noun: [["noun"], ["name"]],
  verb: [["verb"]],
  adjective: [["adj"], ["adv"]],
  adverb: [["adv"], ["adj"]],
  pronoun: [["pron", "det"], ["adj"]],
  article: [["article", "det"], ["pron"]],
  // "am" and "zum" are filed as contractions.
  preposition: [["prep", "postp"], ["contraction"]],
  conjunction: [["conj"]],
  numeral: [["num"]],
  particle: [["particle"], ["adv"], ["intj"]],
  interjection: [["intj"]],
};
// A label made only of these names the standard pronunciation, not a variant.
const STANDARD = new Set(["standard", "Standard", "Standard-German", "Germany"]);

/**
 * The pronunciation of one Wiktionary entry (kaikki.org JSON), or null if it lists no
 * whole transcription. `formOf` marks an entry that is only a form of another word.
 */
export function sliceEntry(e) {
  const senses = e.senses ?? [];
  const sounds = new Map();
  for (const s of e.sounds ?? []) {
    // "[-t͡sən]" is only the end of a word that the line above gives in full.
    if (!s.ipa || /^[[/]-|-[\]/]$|…/u.test(s.ipa)) continue;
    const label = [...(s.tags ?? []), ...(s.raw_tags ?? []), ...(s.note ? [s.note] : [])].join("; ");
    const clean = (text) => text.replace(/\s+/g, " ").trim();
    sounds.set(`${s.ipa}\t${label}`, { ipa: clean(s.ipa), label: clean(label) });
  }
  if (sounds.size === 0) return null;
  const genders = new Set(senses.flatMap((s) => (s.tags ?? []).map((t) => GENDERS[t]).filter(Boolean)));
  const formOf = senses.length > 0 && senses.every((s) => s.form_of || (s.tags ?? []).includes("form-of"));
  return {
    pos: e.pos,
    genders: e.pos === "noun" || e.pos === "name" ? [...genders].sort() : [],
    sounds: [...sounds.values()],
    formOf,
  };
}

/** `entries` maps a lemma to the results of sliceEntry. */
export function formatIpa(entries) {
  const lines = [IPA_HEADER];
  for (const lemma of [...entries.keys()].sort()) {
    // "einige" is filed only as a form: keep those entries when nothing else says the word.
    const all = entries.get(lemma);
    const base = all.filter((e) => !e.formOf);
    const unique = [...new Map((base.length > 0 ? base : all).map((e) => [JSON.stringify([e.pos, e.genders, e.sounds]), e])).values()];
    unique.forEach((e, i) => {
      for (const s of e.sounds) lines.push([lemma, e.pos, e.genders.join(","), i + 1, s.ipa, s.label].join("\t"));
    });
  }
  return lines.join("\n") + "\n";
}

export function parseIpa(tsv) {
  const lemmas = new Map();
  for (const line of tsv.split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const [lemma, pos, genders, entry, ipa, label] = line.split("\t");
    let entries = lemmas.get(lemma);
    if (!entries) lemmas.set(lemma, (entries = []));
    entries[entry - 1] ??= { pos, genders: genders ? genders.split(",") : [], sounds: [] };
    entries[entry - 1].sounds.push({ ipa, label });
  }
  return lemmas;
}

export function loadIpaTable(file = table) {
  return parseIpa(readFileSync(file, "utf8"));
}

// For comparing only: marks that change how a sound is written down, not which word is heard.
// Delimiters, syllable dots, glottal stop, secondary stress, tie bars, non-syllabic mark.
const spelling = (ipa) => ipa.replace(/[/[\]().ʔˌ\s]|\u0361|\u035c|\u032f/gu, "");
const SYLLABIC = /[\u0329\u030d]/u;
const isStandard = (label) => label === "" || label.split("; ").every((part) => STANDARD.has(part));

/** The standard transcriptions of one entry. */
function standardSounds(entry) {
  // Where the source names the standard one, an unlabelled line beside it is no rival:
  // "sein" has /zaɪ̯n/ (Germany) and an unlabelled Swiss /saɪ̯n/.
  const named = entry.sounds.filter((s) => s.label !== "" && isStandard(s.label));
  let sounds = (named.length > 0 ? named : entry.sounds.filter((s) => s.label === "")).map((s) => s.ipa);
  // Beside a /phonemic/ transcription, a [phonetic] one is a finer writing of it.
  if (sounds.some((s) => s.startsWith("/"))) sounds = sounds.filter((s) => s.startsWith("/"));
  // "[ʔanʁuːfɱ̩]" is the quick way of saying the full form listed beside it.
  if (sounds.some((s) => !SYLLABIC.test(s))) sounds = sounds.filter((s) => !SYLLABIC.test(s));
  return sounds;
}

// One of each pronunciation, in its /phonemic/ writing where the source has one.
const distinct = (list) => {
  const found = new Map();
  for (const ipa of list) if (!found.has(spelling(ipa)) || ipa.startsWith("/")) found.set(spelling(ipa), ipa);
  return [...found.values()];
};

function entriesFor(item, entries) {
  if (item.pos === "phrase") return entries;
  for (const group of POS[item.pos] ?? []) {
    let found = entries.filter((e) => group.includes(e.pos));
    if (found.length === 0) continue;
    // A plural-only noun has no gender to go by, though its article is "die".
    if (item.pos === "noun" && item.article && !item.pluralOnly) {
      const gender = ARTICLE_GENDER[item.article];
      const same = found.filter((e) => e.genders.includes(gender));
      if (same.length > 0) found = same;
    }
    return found;
  }
  return [];
}

/**
 * The pronunciation of a vocabulary item ({lemma, pos, article?, pluralOnly?}).
 * - exists: the entries that fit list one pronunciation. `ipa` holds it.
 * - ambiguous, kind "variants": one is standard, the others carry a label (region,
 *   register). `ipa` holds the standard one, `all` every one.
 * - ambiguous, kind "open": the source does not say which one to take (homograph or
 *   two standard forms). `ipa` holds the candidates.
 * - missing: no entry of this spelling and part of speech has a transcription.
 */
export function pronunciation(item, lemmas) {
  const found = entriesFor(item, lemmas.get(item.lemma) ?? []);
  if (found.length === 0) return { status: "missing", ipa: [], all: [] };
  const all = distinct(found.flatMap((e) => e.sounds.map((s) => s.ipa)));
  if (all.length === 1) return { status: "exists", ipa: all, all };
  const standard = distinct(found.flatMap(standardSounds));
  if (standard.length === 1) return { status: "ambiguous", kind: "variants", ipa: standard, all };
  return { status: "ambiguous", kind: "open", ipa: standard.length > 0 ? standard : all, all };
}

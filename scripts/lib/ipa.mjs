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
  pronoun: [["pron", "det"], ["adj"], ["adv"]],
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
// A label made only of "also" marks an equal alternative ("Export"), not a variant.
const isAlso = (label) => label !== "" && label.split("; ").every((part) => part === "also");
const isNamed = (label) => label !== "" && label.split("; ").every((part) => STANDARD.has(part));
const isPhonemic = (ipa) => ipa.startsWith("/");
const phonemicFirst = (list) => (list.some(isPhonemic) ? list.filter(isPhonemic) : list);

// What to cut to get the stem: a syllabic nasal standing for "-ən" ("fɱ̩"), or the length
// mark of a nasal that swallowed it ("trennen" [ˈtʁɛnː]).
const REDUCED_END = /(?:[mnŋɱ][\u0329\u030d]|(?<=[mnŋ])ː)$/u;
// Only for matching a stem: stress, devoicing rings and the way the r is written.
const stem = (text) => text.replace(/ˈ|\u0325|\u030a/gu, "").replace(/r/gu, "ʁ");

/** Whether `short` is only the quick way of saying `full`, which ends in -ən. */
function isReducedOf(short, full) {
  const [a, b] = [spelling(short), spelling(full)];
  return REDUCED_END.test(a) && b.endsWith("ən") && stem(a.replace(REDUCED_END, "")) === stem(b.slice(0, -2));
}

/** The transcriptions of one entry that could be the standard one. */
function standardSounds(entry) {
  const where = (test) => entry.sounds.filter((s) => test(s.label)).map((s) => s.ipa);
  const named = where(isNamed);
  const plain = where((label) => label === "");
  // Beside a /phonemic/ transcription, a [phonetic] one is a finer writing of it. A line the
  // source tags as standard does not overrule an unlabelled /phonemic/ one: the tagged line
  // is often a reduced form ("so" /zɔ/), so both stay until a person chooses.
  const rivals = named.length > 0 ? plain.filter(isPhonemic) : phonemicFirst(plain);
  const sounds = [...phonemicFirst(named), ...rivals, ...where(isAlso)];
  return sounds.filter((short) => !sounds.some((full) => isReducedOf(short, full)));
}

// One of each pronunciation: of equal spellings the /phonemic/ one, then the one tagged standard.
const distinct = (list, named) => {
  const rank = (ipa) => (isPhonemic(ipa) ? 2 : 0) + (named.has(ipa) ? 1 : 0);
  const found = new Map();
  for (const ipa of list) {
    const kept = found.get(spelling(ipa));
    if (kept === undefined || rank(ipa) > rank(kept)) found.set(spelling(ipa), ipa);
  }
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
  const sounds = found.flatMap((e) => e.sounds);
  const named = new Set(sounds.filter((s) => isNamed(s.label)).map((s) => s.ipa));
  const all = distinct(sounds.map((s) => s.ipa), named);
  if (all.length === 1) return { status: "exists", ipa: all, all };
  const standard = distinct(found.flatMap(standardSounds), named);
  if (standard.length === 1) return { status: "ambiguous", kind: "variants", ipa: standard, all };
  return { status: "ambiguous", kind: "open", ipa: standard.length > 0 ? standard : all, all };
}

export const SHOWN_HEADER = "lemma\twords\tipa\tsecond";

// Words whose first line would mislead a learner. An entry only picks a line the source lists
// (a test fails if that line disappears); it never writes one. Not checked by a teacher.
const notTheOtherWord = (ipa, other) => ({ ipa, why: `the other stress is another word: ${other}` });
export const SHOWN_INSTEAD = {
  so: { ipa: "/zoː/", why: "the first line has a short vowel" },
  durch: { ipa: "/dʊʁç/", why: "the line tagged Germany is a northern one" },
  untersagen: { ipa: "[ʔʊntɐˈzaːɡən]", why: "the other lines are southern or lack \"unter\"" },
  August: { ipa: "/aʊ̯ˈɡʊst/", why: "stressed on the first syllable it is the man's name" },
  durchfallen: notTheOtherWord("/ˈdʊʁçfalən/", "to fall through a gap, not an exam"),
  durchsetzen: notTheOtherWord("/ˈdʊrçˌzɛtsən/", "to permeate"),
  überlassen: notTheOtherWord("/yːbərˈlasən/", "to leave over"),
  überlegen: notTheOtherWord("/ˌʔyːbɐˈleːɡən/", "to lay something over"),
  überstehen: notTheOtherWord("/yːbɐˈʃteːən/", "to jut out"),
  übersetzen: notTheOtherWord("/ˌyːbərˈzɛtsən/", "to ferry across"),
  umbauen: notTheOtherWord("/ˈʊmˌbaʊ̯ən/", "to build around"),
  umfassen: notTheOtherWord("/ʔʊmˈfasən/", "to change one's grip"),
  umgehen: notTheOtherWord("/ˈʊmɡeːən/", "to get round, to avoid"),
  umstellen: notTheOtherWord("/ˈʊmˌʃtɛlən/", "to surround"),
  unterschreiben: notTheOtherWord("/ˌʊntəʁˈʃʁaɪ̯bən/", "to write underneath"),
  wiederholen: notTheOtherWord("/ˌviːdɐˈhoːlən/", "to fetch back"),
  Modul: { ipa: "/moˈduːl/", why: "/ˈmoːdʊl/ is the mathematical \"der Modul\"" },
  Dienstagabend: { ipa: "[ˌdiːnstaːkˈʔabn̩t]", why: "the other line marks two main stresses" },
  Donnerstagabend: { ipa: "[ˌdɔnɐstaːkˈʔabn̩t]", why: "the other line marks two main stresses" },
  Sonntagabend: { ipa: "[ˌzɔntaːkˈʔabn̩t]", why: "the other line marks two main stresses" },
  // the first line would mislead
  nichts: { ipa: "[nɪçt͡s]", why: "the first line is the colloquial \"nix\"" },
  besonders: { ipa: "[bəˈzɔndɐs]", why: "the first line is southern" },
  regnen: { ipa: "/ˈʁeː.ɡnən/", why: "the first line has a southern ending" },
  gegen: { ipa: "[ˈɡeː.ɡn̩]", why: "the first line lacks the long vowel" },
  gucken: { ipa: "/ˈɡʊkən/", why: "the first line is \"kucken\"" },
  vierzehn: { ipa: "/ˈfɪʁt͡seːn/", why: "the first line shortens -zehn" },
  sechzehn: { ipa: "/ˈzɛçt͡seːn/", why: "the first line shortens -zehn" },
  beurteilen: { ipa: "[bəˈʔʊʁtaɪ̯lən]", why: "the first line is southern" },
  Herstellung: { ipa: "[ˈheːɐ̯ˌʃtɛlʊŋ]", why: "\"her-\" has a long vowel" },
  // stress pairs where one line is not the standard one
  Büro: { ipa: "/byˈroː/", why: "the other stress is Swiss" },
  Charakter: { ipa: "/kaˈraktər/", why: "the other line is not the standard singular" },
  Tunnel: { ipa: "/ˈtʊnəl/", why: "the other stress is southern" },
  national: { ipa: "/ˌnatsi̯oˈnaːl/", why: "first-syllable stress is only for contrast" },
  Objekt: { ipa: "/ɔpˈjɛkt/", why: "the other stress is not the German standard" },
  Konsens: { ipa: "/kɔnˈzɛns/", why: "the other stress is not the standard one" },
};

// A vowel that carries a syllable, or a consonant marked as carrying one.
const NUCLEUS = /[aeiouyɛɔɪʊʏøœəɐɑæɒ](?!\u032f)|[\u0329\u030d]/gu;
/** The stressed syllable, counted from the start and from the end; undefined without a mark. */
function stressed(ipa) {
  const at = ipa.indexOf("ˈ");
  const count = (text) => (text.match(NUCLEUS) ?? []).length;
  return at < 0 ? undefined : [count(ipa.slice(0, at)), count(ipa.slice(at))];
}
// Both counts, so that a dropped schwa ("Interesse" /ɪnˈtrɛsə/) is not taken for another stress.
function stressDiffers(one, other) {
  const [a, b] = [stressed(one), stressed(other)];
  return a !== undefined && b !== undefined && a[0] !== b[0] && a[1] !== b[1];
}

/**
 * What a card shows: one transcription, or none. Two only where the source leaves the stressed
 * syllable open, because one line alone could then be wrong.
 */
export function shownIpa(item, lemmas) {
  const { kind, ipa, all } = pronunciation(item, lemmas);
  if (all.length === 0) return [];
  if (Object.hasOwn(SHOWN_INSTEAD, item.lemma)) {
    const picked = SHOWN_INSTEAD[item.lemma].ipa;
    return all.includes(picked) ? [picked] : [];
  }
  const other = kind === "open" ? ipa.find((line) => stressDiffers(ipa[0], line)) : undefined;
  return other === undefined ? [ipa[0]] : [ipa[0], other];
}

/**
 * What the app shows (data/lemma/de-ipa-shown.tsv), so that the rules above exist only here.
 * `words` lists what the row answers for: a curriculum part of speech, or "noun:die" where a
 * gender changes the answer. A second transcription means the two differ in stress.
 */
export function formatShown(lemmas) {
  const lines = [SHOWN_HEADER];
  for (const [lemma, entries] of lemmas) {
    const only = new Map([[lemma, entries]]);
    const shown = (pos, article) => shownIpa({ lemma, pos, article }, only).join("\t");
    const rows = new Map();
    const add = (word, ipa) => ipa && rows.set(ipa, [...(rows.get(ipa) ?? []), word]);
    for (const pos of Object.keys(POS)) add(pos, shown(pos));
    for (const article of Object.keys(ARTICLE_GENDER)) {
      if (shown("noun", article) !== shown("noun")) add(`noun:${article}`, shown("noun", article));
    }
    for (const [ipa, words] of rows) lines.push(`${lemma}\t${words.join(",")}\t${ipa}`);
  }
  return lines.join("\n") + "\n";
}

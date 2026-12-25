// Which base words a form with several of them may stand for in its sentence (ADR 0007).
// scripts/lib/lemma.mjs repeats this, and the parity test holds the two together.
import type { CoverageTables } from "./coverage";

/** A base word this much rarer than another of the same form is a stray table entry ("haten"). */
const STRAY_SHARE = 0.05;
const SMALL_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction"]);
const SUBJECTS = new Set(["ich", "du", "er", "es", "wir", "man"]);
/** Forms of "haben", "sein" and "werden": with one of these, a "ge-" form may be a participle. */
const HELPERS = new Set([
  "habe", "hast", "hat", "haben", "habt", "hatte", "hattest", "hatten", "hattet", "bin", "bist", "ist", "sind", "seid",
  "war", "warst", "waren", "wart", "sein", "werde", "wirst", "wird", "werden", "werdet", "wurde", "wurden", "worden",
]);

const lower = (word: string) => word.toLocaleLowerCase("de");
const isCapital = (word: string) => word.charAt(0) !== lower(word.charAt(0));
/** "lang", "lange" and "langen" are one family, as are "Schneider" and "schneiden". */
const stem = (lemma: string) => lower(lemma).replace(/(?<=.{3})in$/u, "").replace(/(?<=.{3})(en|er|es|em|e|n)$/u, "");

export interface Place {
  /** The word as written and the words of its sentence. */
  word: string;
  startsSentence: boolean;
  before?: string;
  clause: readonly string[];
}

/**
 * The plausible base words of a form, one list for each word family. One family means the
 * sentence settles it: any of its words will do. More than one means it does not.
 */
export function readings(lemmas: readonly string[], place: Place, tables: CoverageTables): string[][] {
  const pos = (l: string) => tables.lemmas.get(l)?.pos ?? [];
  const small = (l: string) => pos(l).some((p) => SMALL_POS.has(p));
  const often = (l: string) => tables.lemmas.get(l)?.perMillion ?? 0;
  /** `keep`, unless it keeps nothing. */
  const narrow = (from: readonly string[], keep: (l: string) => boolean) => {
    const kept = from.filter(keep);
    return kept.length > 0 ? kept : [...from];
  };

  let found = [...lemmas];
  const written = lower(place.word);
  // A participle is listed again as an adjective ("geändert", "erhoben"): one family with its verb.
  const verb = found.find((l) => pos(l).includes("verb"));
  const familyOf = (lemma: string) =>
    verb && pos(lemma).some((p) => p === "adj" || p === "adv") && /(t|en|end)$/u.test(lemma) ? stem(verb) : stem(lemma);
  // "Du", "Dich" and "das" are the small word, whatever else the capital is filed under.
  const plain = tables.forms.get(written) ?? [];
  if (plain.length === 1 && pos(plain[0]!).some((p) => p === "pron" || p === "det")) {
    return [[plain[0]!, ...lemmas.filter((l) => l !== plain[0] && lower(l) === lower(plain[0]!))]];
  }
  // "damit" and "wofür" are accepted through their preposition until they are taught.
  const joined = /^(da|dar|wo|wor|hier)/u.exec(written)?.[0];
  if (joined && lemmas.some((l) => pos(l).includes("prep") && written.endsWith(l))) return [[...lemmas].sort((a, b) => Number(b === written) - Number(a === written))];
  // A form that is only a particle ("am") goes with any of its base words.
  if (pos(written).join() === "particle") return [[...lemmas]];
  // The capital: inside a sentence it marks a noun, and no capital marks none.
  if (!place.startsSentence) found = narrow(found, (l) => isCapital(l) === isCapital(place.word));
  // At the start of a sentence "Ich" or "Er" is the small word, not the noun.
  else if (found.some((l) => !isCapital(l) && (small(l) || pos(l).includes("adv")))) {
    found = narrow(found, (l) => !(isCapital(l) && pos(l).includes("noun")));
  }
  const most = Math.max(...found.map(often));
  const itself = (l: string) =>
    (l === place.word || l === lower(place.word)) && (small(l) || pos(l).includes("adv"));
  found = narrow(found, (l) => itself(l) || often(l) >= most * STRAY_SHARE);

  const participle = written.startsWith("ge") && place.clause.some((w) => HELPERS.has(lower(w)));
  // A form that is itself a verb or a small word is that word: "legen" is not "liegen".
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
    const plainly = (text: string) => text.normalize("NFD").replace(/\u0308/gu, "");
    const top = found.reduce((best, l) => (often(l) > often(best) ? l : best), found[0]!);
    const starting = found.filter((l) => written.startsWith(stem(l)));
    const main = plainly(written).startsWith(plainly(stem(top)));
    const rare = Math.max(0, ...starting.map(often)) < often(top) * 0.2;
    found = main || rare ? [top] : narrow(found, (l) => starting.includes(l));
  }

  const families = new Map<string, string[]>();
  for (const lemma of found) families.set(familyOf(lemma), []);
  // A word with a small letter counts for its family though narrowed away: "das Schreiben" is "schreiben".
  // The first one listed is named: of those left, the word as written, but a participle's verb.
  const asWritten = (l: string) => (l === place.word && !isCapital(l) && familyOf(l) === stem(l) ? 0 : found.includes(l) ? 1 : 2);
  for (const lemma of [...lemmas].sort((a, b) => asWritten(a) - asWritten(b))) {
    if (found.includes(lemma) || (!isCapital(lemma) && often(lemma) >= most * STRAY_SHARE)) families.get(familyOf(lemma))?.push(lemma);
  }
  return [...families.values()];
}

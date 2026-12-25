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
const stem = (lemma: string) => lower(lemma).replace(/(?<=.{3})in$/u, "").replace(/(?<=.{3})(en|er|e|n)$/u, "");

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
  const onlyVerb = (l: string) => pos(l).length > 0 && pos(l).every((p) => p === "verb");
  const often = (l: string) => tables.lemmas.get(l)?.perMillion ?? 0;
  /** `keep`, unless it keeps nothing. */
  const narrow = (from: readonly string[], keep: (l: string) => boolean) => {
    const kept = from.filter(keep);
    return kept.length > 0 ? kept : [...from];
  };

  let found = [...lemmas];
  // "am" is "an dem". The tables also list it under "auf", which is wrong.
  if (lower(place.word) === "am") return [found.filter((l) => l !== "auf")];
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

  const written = lower(place.word);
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
  // "führt" is "führen", not "fahren" with another vowel.
  if (!participle && found.every(onlyVerb)) found = narrow(found, (l) => written.startsWith(stem(l)));

  // A participle is listed again as an adjective ("geändert", "erhoben"): one family with its verb.
  const verb = found.find(onlyVerb);
  const familyOf = (lemma: string) =>
    verb && pos(lemma).includes("adj") && /(t|en|end)$/u.test(lemma) ? stem(verb) : stem(lemma);
  const families = new Map<string, string[]>();
  for (const lemma of found) families.set(familyOf(lemma), [...(families.get(familyOf(lemma)) ?? []), lemma]);
  return [...families.values()];
}

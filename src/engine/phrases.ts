// What a taught phrase teaches: a learner who knows "Vielen Dank" knows "Dank". One rule for the
// app and its evals. Node runs the evals without a build step, so this file imports only types.
import type { LemmaTables } from "../ports/lemma-source.ts";

type Tables = Pick<LemmaTables, "lemmas" | "forms">;

// Stand for whoever or whatever fills the gap in a dictionary entry ("sich einigen auf").
const PLACEHOLDERS = new Set(["jd", "jdn", "jdm", "jds", "etw", "sich"]);

/**
 * The words a learner knows by knowing `lemma`: itself, or for a phrase the words in it. A word of
 * a phrase that is only a form ("Grüße") also gives its most frequent base word ("Gruß"). Not all
 * of them: "Hause" is a form of "Haus" and, far rarer, of "hausen".
 */
export function wordsTaughtBy(lemma: string, tables: Tables): string[] {
  if (!/\s/.test(lemma)) return [lemma];
  const words: readonly string[] = lemma.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [];
  return words
    .filter((word) => !PLACEHOLDERS.has(word.toLocaleLowerCase("de")))
    .flatMap((word) => {
      const lower = word.toLocaleLowerCase("de");
      // "Wie" opens a phrase and is the word "wie". Kept with its capital it would be a word of
      // its own, one that takes endings: "Wie" plus "se" made "Wiese" known.
      if (!tables.lemmas.has(word) && !tables.forms.has(word) && tables.lemmas.has(lower)) return [lower];
      // The "s" of "Wie geht's" is in the tables as a form of sausages and share prospectuses.
      if (word.length === 1 || tables.lemmas.has(word)) return [word];
      const bases = [word, lower].flatMap(
        (spelling) => tables.forms.get(spelling) ?? (tables.lemmas.has(spelling) ? [spelling] : []),
      );
      const rank = (base: string) => tables.lemmas.get(base)?.rank ?? Infinity;
      const commonest = [...bases].sort((a, b) => rank(a) - rank(b))[0];
      return commonest === undefined ? [word] : [word, commonest];
    });
}

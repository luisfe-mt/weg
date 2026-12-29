// data/lemma/de-ipa-shown.tsv as a PronunciationSource. The choosing was done when the table
// was built (scripts/lib/ipa.mjs): this only looks up lemma, part of speech and gender.
import type { PronunciationSource } from "../ports/pronunciation-source";

// import() keeps the table out of the start-up bundle until a word card needs it.
const readBundled = async () => (await import("../../data/lemma/de-ipa-shown.tsv?raw")).default;

function parse(tsv: string): Map<string, string[]> {
  const table = new Map<string, string[]>();
  for (const line of tsv.split(/\r?\n/).slice(1)) {
    if (line === "") continue;
    const [lemma, words, ...ipa] = line.split("\t");
    if (!words || ipa.length === 0) throw new Error(`de-ipa-shown.tsv: bad line "${line}"`);
    for (const word of words.split(",")) table.set(`${lemma}\t${word}`, ipa);
  }
  return table;
}

export function createPronunciationSource(read: () => Promise<string> = readBundled): PronunciationSource {
  let table: Promise<Map<string, string[]>> | undefined;
  return {
    of: async (item) => {
      // The table has no phrases, so there is no need to load it for one.
      if (item.pos === "phrase") return [];
      // A failed load is forgotten, so that the next call tries again.
      table ??= read()
        .then(parse)
        .catch((error: unknown) => {
          table = undefined;
          throw error;
        });
      const found = await table;
      const get = (word: string) => found.get(`${item.lemma}\t${word}`);
      // A plural-only noun has no gender to go by, though its article is "die".
      const gendered = item.pos === "noun" && !item.pluralOnly ? get(`noun:${item.article}`) : undefined;
      return gendered ?? get(item.pos) ?? [];
    },
  };
}

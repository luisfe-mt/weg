// The data/lemma/ tables (ADR 0007) as a LemmaSource. de-closed-class.tsv is not read
// here: scripts/build-lemma-data.mjs has already folded it into de-forms.tsv.
import { parseNames } from "../engine/text-request";
import type { LemmaEntry, LemmaSource, LemmaTables } from "../ports/lemma-source";

export interface LemmaFiles {
  frequency: string;
  forms: string;
  names: string;
}

// import() keeps the 2.5 MB of tables out of the start-up bundle until first use.
async function readBundled(): Promise<LemmaFiles> {
  const [frequency, forms, names] = await Promise.all([
    import("../../data/lemma/de-frequency.tsv?raw"),
    import("../../data/lemma/de-forms.tsv?raw"),
    import("../../data/names/de-names.tsv?raw"),
  ]);
  return { frequency: frequency.default, forms: forms.default, names: names.default };
}

/** The data lines of a table, split into columns. The first line is the header. */
function rows(file: string, tsv: string, columns: number): string[][] {
  return tsv
    .split(/\r?\n/)
    .slice(1)
    .filter((line) => line !== "")
    .map((line) => {
      const cells = line.split("\t");
      if (cells.length !== columns) throw new Error(`${file}: expected ${columns} columns in "${line}"`);
      return cells;
    });
}

const list = (cell: string) => (cell ? cell.split(",") : []);

function parse({ frequency, forms, names }: LemmaFiles): LemmaTables {
  const lemmas = new Map<string, LemmaEntry>();
  for (const cells of rows("de-frequency.tsv", frequency, 6)) {
    const [rank, lemma, perMillion, pos, genders, plurals] = cells as [string, string, string, string, string, string];
    const entry = {
      rank: Number(rank),
      perMillion: Number(perMillion),
      pos: list(pos),
      genders: list(genders),
      plurals: list(plurals),
    };
    if (!Number.isInteger(entry.rank) || Number.isNaN(entry.perMillion)) {
      throw new Error(`de-frequency.tsv: bad number for "${lemma}"`);
    }
    lemmas.set(lemma, entry);
  }
  return {
    lemmas,
    names: parseNames(names),
    forms: new Map(
      rows("de-forms.tsv", forms, 2).map((cells) => {
        const [form, of] = cells as [string, string];
        return [form, of.split("|")];
      }),
    ),
  };
}

export function createLemmaSource(read: () => Promise<LemmaFiles> = readBundled): LemmaSource {
  let tables: Promise<LemmaTables> | undefined;
  return {
    load: () => {
      // A failed load is forgotten, so that the next call tries again.
      tables ??= read()
        .then(parse)
        .catch((error: unknown) => {
          tables = undefined;
          throw error;
        });
      return tables;
    },
  };
}

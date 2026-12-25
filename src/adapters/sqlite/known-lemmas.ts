import { getDb } from "../../lib/db";
import type { KnownLemmas } from "../../ports/known-lemmas";
import type { GetDb } from "./database";
import { readRow } from "./rows";

export function createKnownLemmas(db: GetDb = getDb): KnownLemmas {
  return {
    all: async () => {
      const rows = await (await db()).select<unknown[]>(
        "SELECT lemma FROM known_lemmas WHERE status = $1",
        ["known"],
      );
      return new Set(rows.map((row) => readRow("known_lemmas", row).text("lemma")));
    },
    // One statement: the placement test adds hundreds of words at once.
    add: async (lemmas) => {
      await (await db()).execute(
        `INSERT INTO known_lemmas (lemma)
         SELECT value FROM json_each($1) WHERE true
         ON CONFLICT (lemma) DO NOTHING`,
        [JSON.stringify([...lemmas])],
      );
    },
    remove: async (lemmas) => {
      await (await db()).execute("DELETE FROM known_lemmas WHERE lemma IN (SELECT value FROM json_each($1))", [
        JSON.stringify([...lemmas]),
      ]);
    },
  };
}

import { getDb } from "../../lib/db";
import type { ErrorEntry, ErrorLog, ErrorSource, ErrorTag } from "../../ports/error-log";
import type { GetDb } from "./database";
import { ERROR_TAGS, readRow, readRows, type OnDamaged } from "./rows";

const SOURCES: Record<ErrorSource, true> = { srs: true, drill: true, coach: true, languagetool: true };

function toEntry(row: unknown): ErrorEntry {
  const r = readRow("error_log", row);
  const tags = r.json("tags");
  if (!Array.isArray(tags)) throw r.fail("tags", "a list");
  const entry: ErrorEntry = {
    at: r.time("at"),
    source: r.oneOf("source", SOURCES),
    sublevelId: r.text("sublevel_id"),
    tags: tags.map((tag: unknown): ErrorTag => readRow("error_log", { tags: tag }).oneOf("tags", ERROR_TAGS)),
    wrong: r.text("wrong"),
    right: r.text("right"),
  };
  if (r.values.grammar_point_id !== null) entry.grammarPointId = r.text("grammar_point_id");
  if (r.values.item_id !== null) entry.itemId = r.text("item_id");
  if (r.values.unconfirmed === 1) entry.unconfirmed = true;
  return entry;
}

export function createErrorLog(db: GetDb = getDb, onDamaged?: OnDamaged): ErrorLog {
  return {
    // One statement for all entries, so either all are saved or none.
    add: async (entries) => {
      await (await db()).execute(
        `INSERT INTO error_log (at, source, sublevel_id, tags, grammar_point_id, item_id, wrong, "right",
                                unconfirmed)
         SELECT value ->> '$.at', value ->> '$.source', value ->> '$.sublevelId', value ->> '$.tags',
                value ->> '$.grammarPointId', value ->> '$.itemId', value ->> '$.wrong',
                value ->> '$.right', coalesce(value ->> '$.unconfirmed', 0)
           FROM json_each($1)`,
        [JSON.stringify(entries)],
      );
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT at, source, sublevel_id, tags, grammar_point_id, item_id, wrong, "right", unconfirmed
           FROM error_log WHERE at >= $1 ORDER BY at, id`,
        [filter?.since ?? ""],
      );
      return readRows(rows, toEntry, onDamaged);
    },
  };
}

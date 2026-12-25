import { getDb } from "../../lib/db";
import type { StoredText, TextStore } from "../../ports/text-store";
import type { GetDb } from "./database";
import { readRow, readRows, type OnDamaged } from "./rows";

function toText(row: unknown): StoredText {
  const r = readRow("texts", row);
  const coverage = r.number("coverage");
  if (coverage < 0 || coverage > 1) throw r.fail("coverage", "from 0 to 1");
  return {
    // A number in the database, a string in the port.
    id: String(r.integer("id")),
    sublevelId: r.text("sublevel_id"),
    themeId: r.text("theme_id"),
    grammarPointId: r.text("grammar_point_id"),
    title: r.text("title"),
    text: r.text("text"),
    coverage,
    model: r.text("model"),
    promptVersion: r.text("prompt_version"),
    createdAt: r.time("created_at"),
  };
}

export function createTextStore(db: GetDb = getDb, onDamaged?: OnDamaged): TextStore {
  return {
    save: async (text) => {
      const { lastInsertId } = await (await db()).execute(
        `INSERT INTO texts (sublevel_id, theme_id, grammar_point_id, title, text, coverage, model,
                            prompt_version, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          text.sublevelId,
          text.themeId,
          text.grammarPointId,
          text.title,
          text.text,
          text.coverage,
          text.model,
          text.promptVersion,
          text.createdAt,
        ],
      );
      if (lastInsertId === undefined) throw new Error("texts: the database returned no id");
      return { ...text, id: String(lastInsertId) };
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT id, sublevel_id, theme_id, grammar_point_id, title, text, coverage, model,
                prompt_version, created_at
           FROM texts WHERE sublevel_id = $1 ORDER BY created_at DESC, id DESC`,
        [filter.sublevelId],
      );
      return readRows(rows, toText, onDamaged);
    },
  };
}

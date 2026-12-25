import { getDb } from "../../lib/db";
import type { Attempt, AttemptCorrection, AttemptKind, AttemptStore } from "../../ports/attempt-store";
import type { GetDb } from "./database";
import { ERROR_TAGS, readRow, readRows, type OnDamaged } from "./rows";

const KINDS: Record<AttemptKind, true> = { writing: true, speaking: true, retell: true };

function toCorrection(value: unknown): AttemptCorrection {
  const r = readRow("attempts", value);
  const correction: AttemptCorrection = {
    wrong: r.text("wrong"),
    right: r.text("right"),
    hint: r.text("hint"),
    rule: r.text("rule"),
    sure: r.boolean("sure"),
  };
  if (r.values.tag !== undefined) correction.tag = r.oneOf("tag", ERROR_TAGS);
  return correction;
}

function toAttempt(row: unknown): Attempt {
  const r = readRow("attempts", row);
  let feedback: Attempt["feedback"] = null;
  if (r.values.feedback !== null) {
    const f = readRow("attempts", r.json("feedback"));
    feedback = { corrections: f.list("corrections").map(toCorrection), moreCount: f.integer("moreCount") };
  }
  const attempt: Attempt = {
    id: String(r.integer("id")),
    at: r.time("at"),
    sublevelId: r.text("sublevel_id"),
    kind: r.oneOf("kind", KINDS),
    taskId: r.text("task_id"),
    response: r.text("response"),
    feedback,
  };
  if (r.values.audio_path !== null) attempt.audioPath = r.text("audio_path");
  return attempt;
}

export function createAttemptStore(db: GetDb = getDb, onDamaged?: OnDamaged): AttemptStore {
  return {
    save: async (attempt) => {
      const { lastInsertId } = await (await db()).execute(
        `INSERT INTO attempts (at, sublevel_id, kind, task_id, response, feedback, audio_path)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          attempt.at,
          attempt.sublevelId,
          attempt.kind,
          attempt.taskId,
          attempt.response,
          attempt.feedback === null ? null : JSON.stringify(attempt.feedback),
          attempt.audioPath ?? null,
        ],
      );
      if (lastInsertId === undefined) throw new Error("attempts: the database returned no id");
      return { ...attempt, id: String(lastInsertId) };
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT id, at, sublevel_id, kind, task_id, response, feedback, audio_path
           FROM attempts
          WHERE ($1 IS NULL OR sublevel_id = $1) AND ($2 IS NULL OR kind = $2)
          ORDER BY at, id`,
        [filter?.sublevelId ?? null, filter?.kind ?? null],
      );
      return readRows(rows, toAttempt, onDamaged);
    },
  };
}

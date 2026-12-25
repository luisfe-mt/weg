import { getDb } from "../../lib/db";
import type { GateOutcome, GateResult, GateScore, GateStore } from "../../ports/gate-store";
import type { GetDb } from "./database";
import { readRow, readRows, type OnDamaged } from "./rows";

const OUTCOMES: Record<GateOutcome, true> = { pass: true, fail: true, "needs-review": true };
const CONFIDENCE: Record<GateScore["confidence"], true> = { high: true, low: true };

function toScore(value: unknown): GateScore {
  const r = readRow("gate_results", value);
  const score: GateScore = {
    taskId: r.text("taskId"),
    criterion: r.text("criterion"),
    band: r.integer("band"),
    reason: r.text("reason"),
    confidence: r.oneOf("confidence", CONFIDENCE),
    model: r.text("model"),
    promptVersion: r.text("promptVersion"),
  };
  if (r.values.humanBand !== null) score.humanBand = r.integer("humanBand");
  if (r.values.raterNote !== null) score.raterNote = r.text("raterNote");
  return score;
}

const order = (a: GateScore, b: GateScore) =>
  a.taskId.localeCompare(b.taskId) || a.criterion.localeCompare(b.criterion);

function toResult(row: unknown): GateResult {
  const r = readRow("gate_results", row);
  const scores = readRow("gate_results", { scores: r.json("scores") }).list("scores");
  return {
    id: r.text("id"),
    at: r.time("at"),
    sublevelId: r.text("sublevel_id"),
    totalPercent: r.number("total_percent"),
    outcome: r.oneOf("outcome", OUTCOMES),
    scores: scores.map(toScore).sort(order),
  };
}

export function createGateStore(db: GetDb = getDb, onDamaged?: OnDamaged): GateStore {
  return {
    save: async (result) => {
      // Not the row number: the database does not return one for an insert into a view.
      const saved = { ...result, id: crypto.randomUUID() };
      await (await db()).execute("INSERT INTO gate_writes (result) VALUES ($1)", [JSON.stringify(saved)]);
      return { ...saved, scores: [...saved.scores].sort(order) };
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT id, at, sublevel_id, total_percent, outcome,
                (SELECT json_group_array(json_object(
                          'taskId', task_id, 'criterion', criterion, 'band', band, 'reason', reason,
                          'confidence', confidence, 'model', model, 'promptVersion', prompt_version,
                          'humanBand', human_band, 'raterNote', rater_note))
                   FROM gate_scores WHERE result_id = gate_results.id) AS scores
           FROM gate_results
          WHERE ($1 IS NULL OR sublevel_id = $1)
          ORDER BY at, id`,
        [filter?.sublevelId ?? null],
      );
      return readRows(rows, toResult, onDamaged);
    },
    rate: async (resultId, score, rating) => {
      const { rowsAffected } = await (await db()).execute(
        `UPDATE gate_scores SET human_band = $1, rater_note = $2
          WHERE result_id = $3 AND task_id = $4 AND criterion = $5`,
        [rating.humanBand, rating.raterNote ?? null, resultId, score.taskId, score.criterion],
      );
      if (rowsAffected === 0) throw new Error("gate_scores: no such score to rate");
    },
  };
}

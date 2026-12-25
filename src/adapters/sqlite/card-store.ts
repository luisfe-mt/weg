import { getDb } from "../../lib/db";
import type { Card, CardDirection, CardState, CardStore } from "../../ports/card-store";
import type { GetDb } from "./database";
import { MalformedRowError, readRow, type OnDamaged } from "./rows";

export const DIRECTIONS: Record<CardDirection, true> = { production: true, recognition: true };
export const CARD_STATES: Record<CardState, true> = { new: true, learning: true, review: true, relearning: true };

function toCard(row: unknown): Card {
  const r = readRow("cards", row);
  return {
    itemId: r.text("item_id"),
    direction: r.oneOf("direction", DIRECTIONS),
    lemma: r.text("lemma"),
    state: r.oneOf("state", CARD_STATES),
    due: r.time("due"),
    stability: r.number("stability"),
    difficulty: r.number("difficulty"),
    scheduledDays: r.integer("scheduled_days"),
    learningSteps: r.integer("learning_steps"),
    reps: r.integer("reps"),
    lapses: r.integer("lapses"),
    lastReview: r.values.last_review === null ? null : r.time("last_review"),
    suspended: r.flag("suspended"),
  };
}

/**
 * Stands for a card that cannot be read: the item still has a card, so no new one is made over
 * it, and as it is suspended it is never asked, counted or saved.
 */
function placeholder(row: unknown): Card {
  const r = readRow("cards", row);
  const epoch = "1970-01-01T00:00:00.000Z";
  return {
    itemId: r.text("item_id"),
    direction: r.oneOf("direction", DIRECTIONS),
    lemma: "",
    state: "new",
    due: epoch,
    stability: 0,
    difficulty: 0,
    scheduledDays: 0,
    learningSteps: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    suspended: true,
  };
}

export function createCardStore(db: GetDb = getDb, onDamaged?: OnDamaged): CardStore {
  /** `damaged` says what stands in the list for a card that cannot be read. */
  const select = async (sql: string, params: unknown[] = [], damaged: (row: unknown) => Card[] = () => []) =>
    (await (await db()).select<unknown[]>(sql, params)).flatMap((row) => {
      try {
        return [toCard(row)];
      } catch (e) {
        if (!onDamaged || !(e instanceof MalformedRowError)) throw e;
        onDamaged("cards");
        return damaged(row);
      }
    });

  // All cards go in one statement, so either all are saved or none: the plugin has no
  // transactions. "WHERE true" is needed for SQLite to read ON CONFLICT after a SELECT.
  // Never INSERT OR REPLACE: it would delete the card the review log points to.
  const insert = async (cards: readonly Card[], onConflict: string) => {
    await (await db()).execute(
      `INSERT INTO cards (item_id, direction, lemma, state, due, stability, difficulty,
                          scheduled_days, learning_steps, reps, lapses, last_review, suspended)
       SELECT value ->> '$.itemId', value ->> '$.direction', value ->> '$.lemma',
              value ->> '$.state', value ->> '$.due', value ->> '$.stability',
              value ->> '$.difficulty', value ->> '$.scheduledDays',
              value ->> '$.learningSteps', value ->> '$.reps', value ->> '$.lapses',
              value ->> '$.lastReview', value ->> '$.suspended'
         FROM json_each($1) WHERE true
       ON CONFLICT (item_id, direction) ${onConflict}`,
      [JSON.stringify(cards)],
    );
  };

  return {
    get: async (itemId, direction) =>
      (
        await select(
          `SELECT item_id, direction, lemma, state, due, stability, difficulty, scheduled_days,
                  learning_steps, reps, lapses, last_review, suspended
             FROM cards WHERE item_id = $1 AND direction = $2`,
          [itemId, direction],
          (row) => [placeholder(row)],
        )
      )[0],

    all: () =>
      select(
        `SELECT item_id, direction, lemma, state, due, stability, difficulty, scheduled_days,
                learning_steps, reps, lapses, last_review, suspended
           FROM cards ORDER BY item_id, direction`,
        [],
        (row) => [placeholder(row)],
      ),

    due: (at, reviewedAfter) =>
      select(
        `SELECT item_id, direction, lemma, state, due, stability, difficulty, scheduled_days,
                learning_steps, reps, lapses, last_review, suspended
           FROM cards WHERE suspended = 0 AND (due <= $1 OR last_review > $2) ORDER BY due, item_id, direction`,
        [at, reviewedAfter],
      ),

    addNew: (cards) => insert(cards, "DO NOTHING"),

    save: (cards) =>
      insert(
        cards,
        `DO UPDATE SET
           lemma = excluded.lemma, state = excluded.state, due = excluded.due,
           stability = excluded.stability, difficulty = excluded.difficulty,
           scheduled_days = excluded.scheduled_days, learning_steps = excluded.learning_steps,
           reps = excluded.reps, lapses = excluded.lapses, last_review = excluded.last_review,
           suspended = excluded.suspended`,
      ),
  };
}

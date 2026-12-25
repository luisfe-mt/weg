import { getDb } from "../../lib/db";
import type { Rating, Review, ReviewLog } from "../../ports/review-log";
import { CARD_STATES, DIRECTIONS } from "./card-store";
import type { GetDb } from "./database";
import { readRow, readRows, type OnDamaged } from "./rows";

const RATINGS: Record<Rating, true> = { again: true, hard: true, good: true, easy: true };
const ANSWERED_BY: Record<Review["answeredBy"], true> = { typed: true, spoken: true, self: true };

function toReview(row: unknown): Review {
  const r = readRow("reviews", row);
  return {
    itemId: r.text("item_id"),
    direction: r.oneOf("direction", DIRECTIONS),
    rating: r.oneOf("rating", RATINGS),
    at: r.time("at"),
    day: r.text("day"),
    answeredBy: r.oneOf("answered_by", ANSWERED_BY),
    previousState: r.oneOf("previous_state", CARD_STATES),
  };
}

export function createReviewLog(db: GetDb = getDb, onDamaged?: OnDamaged): ReviewLog {
  return {
    append: async (review) => {
      await (await db()).execute(
        `INSERT INTO reviews (item_id, direction, rating, at, day, answered_by, previous_state)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          review.itemId,
          review.direction,
          review.rating,
          review.at,
          review.day,
          review.answeredBy,
          review.previousState,
        ],
      );
    },
    // One statement, through the view of migration 0003: the plugin has no transactions.
    appendWithCard: async (card, review) => {
      await (await db()).execute("INSERT INTO review_writes (card, review) VALUES ($1, $2)", [
        JSON.stringify(card),
        JSON.stringify(review),
      ]);
    },
    list: async (filter) => {
      // Every time sorts after the empty string, so "" means no lower limit.
      const columns = "item_id, direction, rating, at, day, answered_by, previous_state";
      // The first answers of the items that had one on that day. The log itself can be long.
      const rows = await (await db()).select<unknown[]>(
        filter?.introducedOn === undefined
          ? `SELECT ${columns} FROM reviews WHERE at >= $1 ORDER BY at, id`
          : `SELECT ${columns} FROM reviews
              WHERE previous_state = 'new' AND at >= $1
                AND item_id IN (SELECT item_id FROM reviews WHERE previous_state = 'new' AND day = $2)
              ORDER BY at, id`,
        filter?.introducedOn === undefined ? [filter?.since ?? ""] : [filter.since ?? "", filter.introducedOn],
      );
      return readRows(rows, toReview, onDamaged);
    },
  };
}

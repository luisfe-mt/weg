import { getDb } from "../../lib/db";
import type { Rating, Review, ReviewLog } from "../../ports/review-log";
import { CARD_STATES, DIRECTIONS } from "./card-store";
import type { GetDb } from "./database";
import { readRow } from "./rows";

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

export function createReviewLog(db: GetDb = getDb): ReviewLog {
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
    list: async (filter) => {
      // Every time sorts after the empty string, so "" means no lower limit.
      const rows = await (await db()).select<unknown[]>(
        `SELECT item_id, direction, rating, at, day, answered_by, previous_state
           FROM reviews WHERE at >= $1 ORDER BY at, id`,
        [filter?.since ?? ""],
      );
      return rows.map(toReview);
    },
  };
}

import type { Card, CardDirection, CardState } from "./card-store";
import type { IsoTime } from "./clock";

export type Rating = "again" | "hard" | "good" | "easy";

export interface Review {
  itemId: string;
  direction: CardDirection;
  rating: Rating;
  at: IsoTime;
  /** The local day key of `at`, for per-day limits. */
  day: string;
  /** self: the learner rated their own recall. */
  answeredBy: "typed" | "spoken" | "self";
  /** The card's state before this answer; "new" marks the day a card was introduced. */
  previousState: CardState;
}

/** Append-only: there is no update or delete. */
export interface ReviewLog {
  append(review: Review): Promise<void>;
  /**
   * Saves the answered card and its review together: both or neither. The card is left as it is
   * when the stored one is newer; the review is logged either way.
   */
  appendWithCard(card: Card, review: Review): Promise<void>;
  /**
   * Oldest first. `since` includes reviews at that instant. `introducedOn`, a local day key, keeps
   * only the first answers (`previousState` "new") of the items that had one on that day, from
   * any day: enough to say which items were introduced then.
   */
  list(filter?: { since?: IsoTime; introducedOn?: string }): Promise<Review[]>;
}

import type { CardDirection, CardState } from "./card-store.ts";
import type { IsoTime } from "./clock.ts";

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
  /** Oldest first. `since` includes reviews at that instant. */
  list(filter?: { since?: IsoTime }): Promise<Review[]>;
}

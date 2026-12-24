import type { IsoTime } from "./clock.ts";

/** production: the learner produces the German. recognition: the German is shown. */
export type CardDirection = "production" | "recognition";

export type CardState = "new" | "learning" | "review" | "relearning";

/** One vocabulary item in one direction. `itemId` and `direction` together identify it. */
export interface Card {
  itemId: string;
  direction: CardDirection;
  /** Kept on the card so known lemmas can be derived without loading the content. */
  lemma: string;
  state: CardState;
  due: IsoTime;
  // The rest of the FSRS state, needed to schedule the next review.
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  lastReview: IsoTime | null;
  /** Set when the content no longer has the item. Cards are never deleted. */
  suspended: boolean;
}

export interface CardStore {
  get(itemId: string, direction: CardDirection): Promise<Card | undefined>;
  /** Every card, suspended ones included. */
  all(): Promise<Card[]>;
  /** Cards that are not suspended and have `due` at or before `at`, earliest first. */
  due(at: IsoTime): Promise<Card[]>;
  /** Inserts new cards and replaces existing ones with the same item and direction. */
  save(cards: readonly Card[]): Promise<void>;
}

import type { Sublevel, VocabularyItem } from "@/content/types";
import { newCardsForToday } from "@/engine/scheduler";
import type { Services } from "../types";

export type AddResult = "added" | "exists" | "limit";

/**
 * Makes the two cards of a tapped word, unless it has cards already. The scheduler holds the daily
 * limit of new words, so it is asked with this word as the only one there is to introduce.
 */
export async function addCard(item: VocabularyItem, sublevel: Sublevel, services: Services): Promise<AddResult> {
  const [cards, reviews] = await Promise.all([services.cards.all(), services.reviews.list()]);
  // Saving over a card would wipe what the learner has done with it.
  if (cards.some((card) => card.itemId === item.id)) return "exists";
  // No known words are passed: a learner who asks for a card wants it.
  const made = newCardsForToday({ ...sublevel, vocabulary: [item] }, cards, new Set(), services.clock, reviews);
  if (made.length === 0) return "limit";
  await services.cards.save(made);
  return "added";
}

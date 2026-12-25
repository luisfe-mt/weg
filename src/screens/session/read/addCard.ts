import type { VocabularyItem } from "@/content/types";
import { cardsFor } from "@/engine/scheduler";
import type { Services } from "../types";

export type AddResult = "added" | "exists";

/**
 * Saves the two cards of a tapped word, unless it has cards already. There is no daily limit
 * here: the scheduler decides on which day a saved card is first shown.
 */
export async function addCard(item: VocabularyItem, services: Services): Promise<AddResult> {
  const cards = await services.cards.all();
  // Saving over a card would wipe what the learner has done with it.
  if (cards.some((card) => card.itemId === item.id)) return "exists";
  await services.cards.addNew(cardsFor(item, services.clock));
  return "added";
}

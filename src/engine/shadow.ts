// Lines to shadow on a day without a reading text (no key or no connection), from the examples in
// the curriculum, so that the block still works offline (#41).
import type { GrammarPoint, VocabularyItem } from "../content/types";
import type { Card } from "../ports/card-store";
import type { Clock } from "../ports/clock";
import { shadowLines } from "./reading";

export const SHADOW_LINES = 5;

export interface ShadowSources {
  /** Today's point, if the day has one. */
  grammar: GrammarPoint | undefined;
  /** The points taught before today, in the order they were taught. No other point is used. */
  earlierGrammar: readonly GrammarPoint[];
  vocabulary: readonly VocabularyItem[];
  cards: readonly Card[];
}

/**
 * Up to 5 sentences: from today's point, then from the points taught last, then from the words
 * reviewed today. The same for the whole day once the word block is over.
 */
export function exampleShadowLines(
  { grammar, earlierGrammar, vocabulary, cards }: ShadowSources,
  clock: Clock,
): string[] {
  const today = clock.localDay().key;
  const reviewed = new Set(
    cards.filter((c) => c.lastReview && clock.localDay(new Date(c.lastReview)).key === today).map((c) => c.itemId),
  );
  const examples = [
    ...[...(grammar ? [grammar] : []), ...[...earlierGrammar].reverse()].flatMap((point) => point.examples),
    ...vocabulary.filter((item) => reviewed.has(item.id)).map((item) => item.example),
  ];
  // The reading text's own rules decide what can be shadowed, one example at a time.
  const lines = examples.flatMap((example) => (example ? shadowLines(example.de) : []));
  return [...new Set(lines)].slice(0, SHADOW_LINES);
}

// The lines of the shadowing block: those of today's reading text, or else examples from the lesson.
import { useEffect, useState } from "react";
import { listSublevels } from "@/content/curriculum";
import { exampleShadowLines, SHADOW_LINES } from "@/engine/shadow";
import type { Card } from "@/ports/card-store";
import { settled } from "./record";
import type { Lesson, Services } from "./types";

/**
 * A text wins whenever there is one. It can only arrive in the reading block, which comes first and
 * is not returned to, so the lines never change while they are being shadowed.
 * `lines` is undefined while the words reviewed today are being read.
 */
export function useShadowLines(lesson: Lesson, services: Services, textLines: string[], speaking: boolean) {
  const [cards, setCards] = useState<Card[]>();
  const examples = (reviewed: Card[]) =>
    exampleShadowLines(
      {
        grammar: lesson.grammar,
        earlierGrammar: lesson.earlierGrammar,
        vocabulary: listSublevels().flatMap((s) => s.vocabulary),
        cards: reviewed,
      },
      services.clock,
    );
  const fromGrammar = examples([]);
  // The words are only read when the grammar examples are too few.
  const needsCards = speaking && !textLines.length && fromGrammar.length < SHADOW_LINES;

  useEffect(() => {
    if (!needsCards) return;
    settled(services)
      .then(() => services.cards.all())
      .then(setCards, () => setCards([]));
  }, [needsCards, services]);

  if (textLines.length) return { lines: textLines, fromExamples: false };
  if (fromGrammar.length >= SHADOW_LINES) return { lines: fromGrammar, fromExamples: true };
  return { lines: cards && examples(cards), fromExamples: true };
}

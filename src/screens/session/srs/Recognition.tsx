import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { germanForm } from "@/engine/scheduler";
import type { L1 } from "@/ports/ai-gateway";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import type { Rating } from "@/ports/review-log";
import { ignoreRepeat } from "./keys";
import { TEXT } from "./messages";
import { WordDetails } from "./WordDetails";

/** In the order of the keys 1 to 4. */
const RATINGS: { rating: Rating; label: string }[] = [
  { rating: "again", label: "Again" },
  { rating: "hard", label: "Hard" },
  { rating: "good", label: "Good" },
  { rating: "easy", label: "Easy" },
];

interface RecognitionProps {
  item: VocabularyItem;
  l1: L1;
  paused: boolean;
  pronunciations: PronunciationSource;
  onPlay?: (item: VocabularyItem) => void;
  /** Called once, with the rating to store. */
  onAnswer(rating: Rating): void;
}

/** The learner sees the German, thinks of the meaning, reveals it and rates their own recall. */
export function Recognition({ item, l1, paused, pronunciations, onPlay, onAnswer }: RecognitionProps) {
  const [revealed, setRevealed] = useState(false);
  const [rated, setRated] = useState(false);
  const done = useRef(false);
  const answer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (revealed) answer.current?.focus();
  }, [revealed]);

  function rate(rating: Rating) {
    if (done.current) return;
    done.current = true;
    setRated(true);
    onAnswer(rating);
  }

  // On the window, so the keys also work when nothing has the focus.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (paused || rated || event.ctrlKey || event.altKey || event.metaKey) return;
      let act: (() => void) | undefined;
      if (!revealed) {
        // On a button, Space presses that button.
        const onControl = event.target instanceof Element && event.target.closest("button, a, input, textarea");
        if (event.key === " " && !onControl) act = () => setRevealed(true);
      } else {
        const choice = RATINGS[["1", "2", "3", "4"].indexOf(event.key)];
        if (choice) act = () => rate(choice.rating);
      }
      if (!act) return;
      event.preventDefault();
      if (!event.repeat) act();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!revealed) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p lang={l1} className="text-muted-foreground">
          {TEXT.recall[l1]}
        </p>
        <p id="srs-word" lang="de" className="text-4xl">
          {germanForm(item)}
        </p>
        <Button
          size="lg"
          className="focus-visible:ring-ring"
          data-focus
          aria-describedby="srs-word"
          onKeyDown={ignoreRepeat}
          onClick={() => setRevealed(true)}
        >
          Show meaning (Space)
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-4">
      {/* Takes the focus, so that it is read out and no button is pressed by accident. */}
      <div
        ref={answer}
        tabIndex={-1}
        data-focus={!rated || undefined}
        className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      >
        <WordDetails item={item} l1={l1} pronunciations={pronunciations} onPlay={onPlay} />
      </div>
      {rated ? (
        <p role="status" lang={l1}>
          {TEXT.rated[l1]}
        </p>
      ) : (
        <>
          <p lang={l1} className="text-muted-foreground">
            {TEXT.rate[l1]}
          </p>
          <div role="group" aria-label="Rating" className="flex flex-wrap gap-3">
            {RATINGS.map(({ rating, label }, i) => (
              <Button
                key={rating}
                size="lg"
                variant="outline"
                className="focus-visible:ring-ring"
                onKeyDown={ignoreRepeat}
                onClick={() => rate(rating)}
              >
                {label} ({i + 1})
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

import { useRef, useState, type FormEvent } from "react";
import { germanLetterKey } from "@/components/germanKeys";
import { GermanLetters } from "@/components/GermanLetters";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { isPair } from "@/content/word-pairs";
import { germanForm, gradeTyped, ratingWhenShown, type GradeReason, type TypedGrade } from "@/engine/scheduler";
import type { L1 } from "@/ports/ai-gateway";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import type { Rating } from "@/ports/review-log";
import { ignoreRepeat } from "./keys";
import type { Queue } from "./load";
import { REASONS, TEXT } from "./messages";
import { WordDetails } from "./WordDetails";

/** The last right word that was not the card's. */
interface Other {
  grade: Extract<TypedGrade, { otherWord: VocabularyItem }>;
  typed: string;
  /** Counts them, so that the same word typed again is announced again. */
  times: number;
}

type State =
  | { step: "asking"; other?: Other }
  | { step: "graded"; rating: Rating; reasons: GradeReason[] }
  | { step: "shown" };

interface ProductionProps {
  item: VocabularyItem;
  queue: Queue;
  l1: L1;
  pronunciations: PronunciationSource;
  onPlay?: (item: VocabularyItem) => void;
  /** Called once, with the rating to store. */
  onAnswer(rating: Rating, typed: string, shown?: boolean): void;
}

/** The learner sees the meaning and types the German. */
export function Production({ item, queue, l1, pronunciations, onPlay, onAnswer }: ProductionProps) {
  const [typed, setTyped] = useState("");
  const [state, setState] = useState<State>({ step: "asking" });
  const field = useRef<HTMLInputElement>(null);
  /** Set at once, so that two quick presses of Enter cannot answer twice. */
  const done = useRef(false);
  const asking = state.step === "asking";
  const other = state.step === "asking" ? state.other : undefined;
  const shownRating = other && ratingWhenShown(other.grade);

  function submit(event: FormEvent) {
    event.preventDefault();
    // Punctuation alone is not an answer; "?" means "I don't know".
    if (done.current || !/[\p{L}?]/u.test(typed)) return;
    const grade = gradeTyped(item, typed, queue.others, queue.course, isPair);
    if ("otherWord" in grade) {
      setState({ step: "asking", other: { grade, typed: typed.trim(), times: (other?.times ?? 0) + 1 } });
      field.current?.select();
      return;
    }
    done.current = true;
    setState({ step: "graded", rating: grade.rating, reasons: grade.reasons });
    onAnswer(grade.rating, typed.trim());
  }

  return (
    <form className="flex w-full flex-col items-start gap-4" onSubmit={submit}>
      <p id="srs-instruction" lang={l1} className="text-muted-foreground">
        {TEXT.produce[l1]}
      </p>
      <p id="srs-question" lang={l1} className="text-3xl">
        {item.translations[l1].join(", ")}
      </p>
      <input
        ref={field}
        lang="de"
        aria-label="The German word"
        aria-describedby="srs-instruction srs-question srs-letters"
        data-focus={asking || undefined}
        className="w-full rounded-md border border-muted-foreground bg-background px-3 py-2 text-3xl focus-visible:outline-2 focus-visible:outline-ring"
        readOnly={!asking}
        // The learner's own German is what gets checked, so the browser must not fix it.
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={germanLetterKey}
      />
      {/* Always there, so that a screen reader announces what appears in it. */}
      <div role="status" lang={l1} className="flex flex-col gap-1 text-xl">
        {other && (
          <div key={other.times} className="flex flex-col gap-1">
            {other.grade.otherWord.id === item.id ? (
              <p>{TEXT.ownForm[l1]}</p>
            ) : (
              <>
                <p>{TEXT.otherRight[l1]}</p>
                <p lang="de" className="text-2xl">
                  {germanForm(other.grade.otherWord)}
                </p>
                <p>{TEXT.askAgain[l1]}</p>
              </>
            )}
          </div>
        )}
        {state.step === "shown" && <p>{TEXT.shown[l1]}</p>}
        {state.step === "graded" && (
          <>
            <p className="font-semibold">
              {state.rating === "good" ? TEXT.correct[l1] : state.rating === "again" ? TEXT.wrong[l1] : null}
            </p>
            {state.reasons.map((reason) => (
              <p key={reason}>
                {(reason === "article" && item.pos === "adjective" ? TEXT.adjectiveArticle : REASONS[reason])[l1]}
              </p>
            ))}
          </>
        )}
      </div>
      {asking ? (
        <>
          <GermanLetters l1={l1} hintId="srs-letters" field={() => field.current} />
          <p lang={l1} className="text-muted-foreground">
            {TEXT.unknown[l1]}
          </p>
          <div className="flex gap-3">
            <Button type="submit" size="lg" className="focus-visible:ring-ring" onKeyDown={ignoreRepeat}>
              Check (Enter)
            </Button>
            {other && shownRating && (
              // The way on for a learner who cannot think of the card's word.
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="focus-visible:ring-ring"
                onKeyDown={ignoreRepeat}
                onClick={() => {
                  if (done.current) return;
                  done.current = true;
                  setState({ step: "shown" });
                  onAnswer(shownRating, other.typed, true);
                }}
              >
                Show the word
              </Button>
            )}
          </div>
        </>
      ) : (
        <WordDetails item={item} l1={l1} pronunciations={pronunciations} onPlay={onPlay} />
      )}
    </form>
  );
}

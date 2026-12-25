import { useId, useRef, type KeyboardEvent } from "react";
import { germanLetterKey } from "@/components/germanKeys";
import { GermanLetters } from "@/components/GermanLetters";
import type { L1 } from "@/ports/ai-gateway";

interface EditorProps {
  value: string;
  l1: L1;
  /** While a check runs, and once the learner can no longer resubmit. */
  readOnly: boolean;
  describedBy: string;
  onChange(value: string): void;
  onSubmit(): void;
}

export function Editor({ value, l1, readOnly, describedBy, onChange, onSubmit }: EditorProps) {
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      if (!event.repeat) onSubmit();
      return;
    }
    germanLetterKey(event);
  }

  return (
    <>
      <textarea
        ref={field}
        lang="de"
        aria-label="Your text"
        aria-describedby={readOnly ? describedBy : `${describedBy} ${hintId}`}
        autoFocus
        rows={9}
        readOnly={readOnly}
        className="w-full rounded-md border border-muted-foreground bg-background p-3 text-2xl focus-visible:outline-2 focus-visible:outline-ring"
        // The learner's own German is what gets checked, so the browser must not fix it.
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keyDown}
      />
      {!readOnly && <GermanLetters l1={l1} hintId={hintId} field={() => field.current} />}
    </>
  );
}

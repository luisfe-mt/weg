import { useRef, type FormEvent, type KeyboardEvent } from "react";
import { germanLetterKey } from "@/components/germanKeys";
import { GermanLetters } from "@/components/GermanLetters";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import { TEXT } from "./messages";

interface RetellProps {
  /** Kept by the block, so that going back to the text or a failed save does not lose it. */
  value: string;
  l1: L1;
  saving: boolean;
  onChange(value: string): void;
  onSave(): void;
}

export function Retell({ value, l1, saving, onChange, onSave }: RetellProps) {
  const field = useRef<HTMLTextAreaElement>(null);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (value.trim()) onSave();
    else field.current?.focus();
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && event.ctrlKey && !event.repeat) submit(event);
    else germanLetterKey(event);
  }

  return (
    <form className="flex w-full flex-col items-start gap-4" onSubmit={submit}>
      <p lang={l1} id="retell-instruction" className="text-lg">
        {TEXT.retell[l1]}
      </p>
      <textarea
        ref={field}
        lang="de"
        aria-label="Your summary"
        aria-describedby="retell-instruction retell-letters"
        autoFocus
        rows={6}
        className="w-full rounded-md border border-muted-foreground bg-background p-3 text-2xl focus-visible:outline-2 focus-visible:outline-ring"
        // The learner's own German is what gets stored, so the browser must not fix it.
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keyDown}
      />
      <GermanLetters l1={l1} hintId="retell-letters" field={() => field.current} />
      <Button type="submit" size="lg" className="focus-visible:ring-ring" aria-disabled={saving}>
        Save summary (Ctrl+Enter)
      </Button>
    </form>
  );
}

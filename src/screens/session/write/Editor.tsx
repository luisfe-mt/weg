import { useRef, type KeyboardEvent, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import { TEXT } from "./messages";

/** For keyboards without them. */
const LETTERS = ["ä", "ö", "ü", "ß"];
/** Alt with these keys, the same as in the grammar drills. */
const SHORTCUTS: Record<string, string> = { a: "ä", o: "ö", u: "ü", s: "ß" };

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

  function insert(letter: string, capital: boolean) {
    const area = field.current;
    if (!area) return;
    // "ß" has no capital that the content would use.
    const text = capital && letter !== "ß" ? letter.toLocaleUpperCase("de") : letter;
    area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
    onChange(area.value);
    area.focus();
  }

  function keyDown(event: KeyboardEvent) {
    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      if (!event.repeat) onSubmit();
      return;
    }
    // AltGr arrives as Ctrl with Alt and types letters of its own.
    if (readOnly || !event.altKey || event.ctrlKey) return;
    const letter = SHORTCUTS[event.key.toLowerCase()];
    if (!letter) return;
    event.preventDefault();
    insert(letter, event.shiftKey);
  }

  return (
    <>
      <textarea
        ref={field}
        lang="de"
        aria-label="Your text"
        aria-describedby={describedBy}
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
      {!readOnly && (
        <>
          <div role="group" aria-label="German letters (Shift for a capital)" className="flex gap-2">
            {LETTERS.map((letter) => (
              <Button
                key={letter}
                type="button"
                variant="outline"
                className="text-lg focus-visible:ring-ring"
                onClick={(event: MouseEvent) => insert(letter, event.shiftKey)}
              >
                {letter}
              </Button>
            ))}
          </div>
          <p lang={l1} className="text-muted-foreground">
            {TEXT.letters[l1]}
          </p>
        </>
      )}
    </>
  );
}

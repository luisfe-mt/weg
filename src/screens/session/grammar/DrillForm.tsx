import { useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Drill } from "@/content/types";
import type { PointDrill } from "@/engine/drills";
import type { L1 } from "@/ports/ai-gateway";
import { GAP, wantsWholeWord } from "./gaps";

/** For drills that bring no instruction of their own. */
const INSTRUCTIONS: Record<Drill["type"], string> = {
  transform: "Rewrite the sentence.",
  complete: "Fill the gaps.",
  build: "Put the words in order.",
  say: "Say it aloud, then type it.",
};

/** For keyboards without them: the engine does not accept "ae" for "ä". */
const LETTERS = ["ä", "ö", "ü", "ß"];

const FIELD =
  "rounded-md border border-muted-foreground bg-background px-2 py-1 text-2xl " +
  "focus-visible:outline-2 focus-visible:outline-ring";

interface DrillFormProps {
  drill: PointDrill;
  l1: L1;
  /** After the check the answer stays on screen but cannot be changed. */
  checked: boolean;
  /** One entry per field, none of them empty. */
  onCheck(values: string[]): void;
}

export function DrillForm({ drill, l1, checked, onCheck }: DrillFormProps) {
  // Only `complete` drills have fields inside the sentence.
  const parts = drill.type === "complete" ? drill.prompt.split(GAP) : [drill.prompt];
  const inline = parts.length > 1;
  const [values, setValues] = useState<string[]>(() => Array(inline ? parts.length - 1 : 1).fill(""));
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  /** The field the letter buttons write into. */
  const lastField = useRef(0);
  const instructionId = useId();
  const promptId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (checked) return;
    // An empty field is not an answer: go to it instead of checking.
    const empty = values.findIndex((value) => !value.trim());
    if (empty === -1) onCheck(values);
    else fields.current[empty]?.focus();
  }

  function insert(letter: string, event: MouseEvent) {
    const field = fields.current[lastField.current];
    if (!field) return;
    // "ß" has no capital that the content would use.
    const text = event.shiftKey && letter !== "ß" ? letter.toLocaleUpperCase("de") : letter;
    field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
    setValues((all) => all.map((value, i) => (i === lastField.current ? field.value : value)));
    field.focus();
  }

  function field(i: number, label: string, className: string, placeholder?: string) {
    return (
      <input
        ref={(element) => {
          fields.current[i] = element;
        }}
        className={`${FIELD} ${className}`}
        lang="de"
        aria-label={label}
        aria-describedby={`${instructionId} ${promptId}`}
        placeholder={placeholder}
        autoFocus={i === 0}
        readOnly={checked}
        // The learner's own German is what gets checked, so the browser must not fix it.
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        value={values[i]}
        onFocus={() => {
          lastField.current = i;
        }}
        onChange={(event) => {
          const { value } = event.target;
          setValues((all) => all.map((old, j) => (j === i ? value : old)));
        }}
      />
    );
  }

  let wholeWord = false;
  const sentence = parts.slice(0, -1).map((part, i) => {
    const stem = /\p{L}*$/u.exec(part)![0];
    const whole = wantsWholeWord(drill, i, stem);
    wholeWord ||= whole;
    return (
      <span key={i}>
        {part.slice(0, part.length - stem.length)}
        <span className="whitespace-nowrap">
          {!whole && stem}
          {field(
            i,
            parts.length > 2 ? `Gap ${i + 1} of ${parts.length - 1}` : "Gap",
            stem && !whole ? "w-28" : "w-52",
            whole ? `${stem}…` : undefined,
          )}
        </span>
      </span>
    );
  });

  return (
    <form className="flex flex-col items-start gap-4" onSubmit={submit}>
      <p id={instructionId} lang={drill.instruction ? l1 : "en"} className="text-muted-foreground">
        {drill.instruction?.[l1] ?? INSTRUCTIONS[drill.type]}
      </p>
      {inline ? (
        <>
          <p lang="de" className="text-2xl leading-loose">
            {sentence}
            {parts.at(-1)}
          </p>
          {/* What a screen reader says with each field, without the fields in it. */}
          <p id={promptId} lang="de" className="sr-only">
            {parts.join(" … ")}
          </p>
          {wholeWord && <p>Type the whole word.</p>}
        </>
      ) : (
        <>
          <p id={promptId} lang="de" className="text-2xl">
            {drill.prompt}
          </p>
          {field(0, "Your answer", "w-full")}
        </>
      )}
      {!checked && (
        <>
          <div role="group" aria-label="German letters (Shift for a capital)" className="flex gap-2">
            {LETTERS.map((letter) => (
              <Button
                key={letter}
                type="button"
                variant="outline"
                className="text-lg focus-visible:ring-ring"
                title="Hold Shift for a capital"
                onClick={(event) => insert(letter, event)}
              >
                {letter}
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground">If you do not know the answer, type ? and press Enter.</p>
          <Button type="submit" size="lg" className="focus-visible:ring-ring">
            Check (Enter)
          </Button>
        </>
      )}
    </form>
  );
}

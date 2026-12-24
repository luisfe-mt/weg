import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Drill, Explanation } from "@/content/types";
import type { PointDrill } from "@/engine/drills";
import type { L1 } from "@/ports/ai-gateway";
import { GAP, gluedTo } from "./gaps";

/** For drills that bring no instruction of their own. */
const INSTRUCTIONS: Record<Drill["type"], Explanation> = {
  transform: { en: "Rewrite the sentence.", es: "Reescribe la frase." },
  complete: { en: "Fill the gaps.", es: "Completa los huecos." },
  build: { en: "Put the words in order.", es: "Ordena las palabras." },
  say: { en: "Say it aloud, then type it.", es: "Dilo en voz alta y luego escríbelo." },
};

const HINTS: Explanation = {
  en: "If you do not know the answer, type ? and press Enter. For ä, ö, ü and ß press Alt with a, o, u or s; add Shift for a capital.",
  es: "Si no sabes la respuesta, escribe ? y pulsa Enter. Para ä, ö, ü y ß pulsa Alt con a, o, u o s; añade Shift para la mayúscula.",
};

/** For keyboards without them: the engine does not accept "ae" for "ä". */
const LETTERS = ["ä", "ö", "ü", "ß"];
/** Alt with these keys, because Tab cannot reach the buttons from the first of two gaps. */
const SHORTCUTS: Record<string, string> = { a: "ä", o: "ö", u: "ü", s: "ß" };

const FIELD =
  "rounded-md border border-muted-foreground bg-background px-2 py-1 text-2xl " +
  "focus-visible:outline-2 focus-visible:outline-ring";

interface DrillFormProps {
  drill: PointDrill;
  l1: L1;
  /** After the check the answer stays on screen but cannot be changed. */
  checked: boolean;
  /** One entry per field, each with a letter, a digit or "?". */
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
    // An empty field, or one with only punctuation, is not an answer: go to it instead.
    const empty = values.findIndex((value) => !/[\p{L}\p{N}?]/u.test(value));
    if (empty === -1) onCheck(values);
    else fields.current[empty]?.focus();
  }

  function insert(letter: string, capital: boolean) {
    const field = fields.current[lastField.current];
    if (!field) return;
    // "ß" has no capital that the content would use.
    const text = capital && letter !== "ß" ? letter.toLocaleUpperCase("de") : letter;
    field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
    setValues((all) => all.map((value, i) => (i === lastField.current ? field.value : value)));
    field.focus();
  }

  function shortcut(event: KeyboardEvent) {
    // AltGr arrives as Ctrl with Alt and types letters of its own.
    if (checked || !event.altKey || event.ctrlKey) return;
    const letter = SHORTCUTS[event.key.toLowerCase()];
    if (!letter) return;
    event.preventDefault();
    insert(letter, event.shiftKey);
  }

  function field(i: number, label: string, className: string) {
    return (
      <input
        ref={(element) => {
          fields.current[i] = element;
        }}
        className={`${FIELD} ${className}`}
        lang="de"
        aria-label={label}
        aria-describedby={`${instructionId} ${promptId}`}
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
        onKeyDown={shortcut}
        onChange={(event) => {
          const { value } = event.target;
          setValues((all) => all.map((old, j) => (j === i ? value : old)));
        }}
      />
    );
  }

  const sentence = parts.slice(0, -1).map((part, i) => {
    const { stem } = gluedTo(drill.prompt, i);
    return (
      <span key={i}>
        {part.slice(0, part.length - stem.length)}
        {/* The start of a word stays in front of its field, on the same line. */}
        <span className="whitespace-nowrap">
          {stem}
          {field(i, parts.length > 2 ? `Gap ${i + 1} of ${parts.length - 1}` : "Gap", stem ? "w-40" : "w-52")}
        </span>
      </span>
    );
  });

  return (
    <form className="flex flex-col items-start gap-4" onSubmit={submit}>
      <p id={instructionId} lang={l1} className="text-muted-foreground">
        {(drill.instruction ?? INSTRUCTIONS[drill.type])[l1]}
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
                onClick={(event) => insert(letter, event.shiftKey)}
              >
                {letter}
              </Button>
            ))}
          </div>
          <p lang={l1} className="text-muted-foreground">
            {HINTS[l1]}
          </p>
          <Button type="submit" size="lg" className="focus-visible:ring-ring">
            Check (Enter)
          </Button>
        </>
      )}
    </form>
  );
}

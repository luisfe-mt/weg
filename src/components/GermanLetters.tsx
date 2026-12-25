// ä ö ü ß for every field the learner types German into: the buttons and the hint about the
// shortcut. A field takes `germanLetterKey` (germanKeys.ts) as part of its key handler and names
// the hint's id in `aria-describedby`, so that a screen reader says the shortcut with the field.
import { Button } from "@/components/ui/button";
import type { Explanation } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import { LETTERS, typeGermanLetter, type Field } from "./germanKeys";

/** "Left", because the right Alt key is AltGr on German, Spanish and US-International keyboards. */
const HINT: Explanation = {
  en: "For ä, ö, ü and ß press left Alt with a, o, u or s; add Shift for a capital.",
  es: "Para ä, ö, ü y ß pulsa Alt izquierdo con a, o, u o s; añade Shift para la mayúscula.",
};

interface GermanLettersProps {
  l1: L1;
  hintId: string;
  /** The field the buttons write into. */
  field(): Field | null | undefined;
}

export function GermanLetters({ l1, hintId, field }: GermanLettersProps) {
  return (
    <>
      <div role="group" aria-label="German letters (Shift for a capital)" aria-describedby={hintId} className="flex gap-2">
        {LETTERS.map((letter) => (
          <Button
            key={letter}
            type="button"
            variant="outline"
            className="text-lg focus-visible:ring-ring"
            onClick={(event) => {
              const target = field();
              if (target) typeGermanLetter(target, letter, event.shiftKey);
            }}
          >
            {letter}
          </Button>
        ))}
      </div>
      <p id={hintId} lang={l1} className="text-muted-foreground">
        {HINT[l1]}
      </p>
    </>
  );
}

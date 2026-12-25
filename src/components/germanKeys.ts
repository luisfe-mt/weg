// Typing ä ö ü ß into a German field, by shortcut or by button. The buttons and the hint are in
// GermanLetters.tsx.
import type { KeyboardEvent } from "react";

/** For keyboards without them: the engine does not accept "ae" for "ä". */
export const LETTERS = ["ä", "ö", "ü", "ß"];
/** Alt with these keys, because Tab cannot reach the buttons from the first of two gaps. */
const SHORTCUTS: Record<string, string> = { a: "ä", o: "ö", u: "ü", s: "ß" };

export type Field = HTMLInputElement | HTMLTextAreaElement;

export function typeGermanLetter(field: Field, letter: string, capital: boolean) {
  if (field.readOnly) return;
  // "ß" has no capital that the content would use.
  const text = capital && letter !== "ß" ? letter.toLocaleUpperCase("de") : letter;
  field.focus();
  // `insertText` is what typing does, so Ctrl+Z takes the letter back; `setRangeText` would
  // empty the undo history. Deprecated, but WebView2 has nothing else for this.
  if (document.execCommand?.("insertText", false, text)) return;
  field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export function germanLetterKey(event: KeyboardEvent<Field>) {
  // AltGr types letters of its own (@, €, [ ]). Windows reports it as Ctrl with Alt, or by name.
  if (!event.altKey || event.ctrlKey || event.metaKey || event.getModifierState("AltGraph")) return;
  const letter = SHORTCUTS[event.key.toLowerCase()];
  if (!letter) return;
  event.preventDefault();
  typeGermanLetter(event.currentTarget, letter, event.shiftKey);
}

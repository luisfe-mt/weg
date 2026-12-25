import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useId, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { L1 } from "@/ports/ai-gateway";
import { GermanLetters } from "./GermanLetters";
import { germanLetterKey } from "./germanKeys";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "execCommand");
});

function Field({ l1 = "en", readOnly = false }: { l1?: L1; readOnly?: boolean }) {
  const [value, setValue] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  return (
    <>
      <textarea
        ref={field}
        aria-label="Text"
        aria-describedby={hintId}
        readOnly={readOnly}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={germanLetterKey}
      />
      <output>{value}</output>
      <GermanLetters l1={l1} hintId={hintId} field={() => field.current} />
    </>
  );
}

const field = () => screen.getByRole<HTMLTextAreaElement>("textbox");
/** False when the key's own effect was prevented. */
const press = (key: string, more: KeyboardEventInit = {}) => fireEvent.keyDown(field(), { key, ...more });

describe("GermanLetters", () => {
  it("types at the caret, and the field's owner hears of it", () => {
    render(<Field />);
    fireEvent.change(field(), { target: { value: "Fu" } });
    field().setSelectionRange(1, 1);
    press("a", { altKey: true });
    expect(screen.getByRole("status")).toHaveTextContent("Fäu");
    expect([field().selectionStart, field().selectionEnd]).toEqual([2, 2]);
    field().setSelectionRange(0, 3);
    fireEvent.click(screen.getByRole("button", { name: "ü" }), { shiftKey: true });
    expect(field()).toHaveValue("Ü");
  });

  it("types as the keyboard does where it can, so that undo keeps working", () => {
    const execCommand = vi.fn(() => true);
    Object.assign(document, { execCommand });
    render(<Field />);
    press("s", { altKey: true });
    expect(execCommand).toHaveBeenCalledExactlyOnceWith("insertText", false, "ß");
    // Writing into the field as well would type the letter twice.
    expect(field()).toHaveValue("");
  });

  it("leaves AltGr and other shortcuts to the keyboard layout", () => {
    render(<Field />);
    // German, Spanish and US-International: @, €, brackets and, on the last, á.
    for (const key of ["@", "€", "[", "]", "a", "s"]) {
      expect(press(key, { ctrlKey: true, altKey: true })).toBe(true);
      expect(press(key, { altKey: true, modifierAltGraph: true })).toBe(true);
    }
    expect(press("a", { altKey: true, metaKey: true })).toBe(true);
    expect(press("a")).toBe(true);
    expect(press("x", { altKey: true })).toBe(true);
    expect(field()).toHaveValue("");
  });

  it("does not write into a read-only field", () => {
    render(<Field readOnly />);
    press("a", { altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "ö" }));
    expect(field()).toHaveValue("");
  });

  it("says the left Alt key, in both languages, from the field itself", () => {
    const { unmount } = render(<Field />);
    expect(field()).toHaveAccessibleDescription(/press left Alt with a, o, u or s/);
    unmount();
    render(<Field l1="es" />);
    expect(field()).toHaveAccessibleDescription(/pulsa Alt izquierdo con a, o, u o s/);
  });
});

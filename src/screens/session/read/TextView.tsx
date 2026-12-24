import { useRef, useState, type KeyboardEvent } from "react";
import type { Chunk, Word } from "./words";

interface TextViewProps {
  lines: Chunk[][];
  /** Index of the word whose card is open. */
  open?: number;
  isNew(word: Word): boolean;
  onOpen(word: Word): void;
}

/**
 * The text with every word as a button. Only one of them is in the Tab order (the last one used),
 * so Tab passes the text in one step; the arrow keys, Home and End move between the words.
 */
export function TextView({ lines, open, isNew, onOpen }: TextViewProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [current, setCurrent] = useState(open ?? 0);

  function move(event: KeyboardEvent) {
    const last = buttons.current.length - 1;
    const target = { ArrowRight: current + 1, ArrowLeft: current - 1, Home: 0, End: last }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    buttons.current[Math.min(last, Math.max(0, target))]?.focus();
  }

  return (
    <div lang="de" className="flex flex-col gap-3 text-2xl leading-loose" onKeyDown={move}>
      {lines.map((chunks, i) => (
        <p key={i}>
          {chunks.map((chunk, j) => (
            <span key={j}>
              {j > 0 && " "}
              <span className="whitespace-nowrap">
                {chunk.map((part, k) =>
                  typeof part === "string" ? (
                    part
                  ) : (
                    <button
                      key={k}
                      type="button"
                      ref={(element) => {
                        buttons.current[part.index] = element;
                      }}
                      tabIndex={part.index === current ? 0 : -1}
                      aria-expanded={part.index === open}
                      data-new={isNew(part) || undefined}
                      className={
                        "cursor-pointer rounded-sm decoration-dotted underline-offset-8 hover:bg-accent " +
                        "focus-visible:outline-2 focus-visible:outline-ring data-new:underline aria-expanded:bg-accent"
                      }
                      onFocus={() => setCurrent(part.index)}
                      onClick={(event) => {
                        // A click does not focus a button everywhere, and closing the card returns there.
                        event.currentTarget.focus();
                        onOpen(part);
                      }}
                    >
                      {part.text}
                    </button>
                  ),
                )}
              </span>
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

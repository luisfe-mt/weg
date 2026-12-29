import { Pronunciation } from "@/components/Pronunciation";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { germanForm } from "@/engine/scheduler";
import type { L1 } from "@/ports/ai-gateway";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import type { AddResult } from "./addCard";
import { TEXT } from "./messages";

export type CardStatus = AddResult | "saving" | "addFailed";

export interface OpenWord {
  /** As written in the text, and the base words it may be. */
  written: string;
  bases: string[];
  items: VocabularyItem[];
  isNew: boolean;
}

interface WordCardProps {
  /** Absent while no word is open. */
  word?: OpenWord;
  /** By item id. */
  statuses: Record<string, CardStatus>;
  l1: L1;
  pronunciations: PronunciationSource;
  onAdd(item: VocabularyItem): void;
  onClose(): void;
}

export function WordCard({ word, statuses, l1, pronunciations, onAdd, onClose }: WordCardProps) {
  return (
    // Sticky, so that a word high up in a long text does not open its card out of sight.
    <section
      aria-label={word && "Word"}
      className={word ? "sticky bottom-0 flex w-full flex-col items-start gap-3 border-t bg-background py-4" : undefined}
    >
      {/* Always there: a screen reader says nothing for a region that arrives with its text. */}
      <div role="status" className="flex flex-col gap-3">
        {word?.items.length === 0 && (
          <>
            <p lang="de" className="text-2xl font-semibold">
              {word.bases.join(", ") || word.written}
            </p>
            <p lang={l1}>{TEXT.noMeaning[l1]}</p>
          </>
        )}
        {word?.items.map((item) => {
          const status = statuses[item.id];
          return (
            <div key={item.id} className="flex flex-col items-start gap-1">
              <p lang="de" className="text-2xl font-semibold">
                {germanForm(item)}
              </p>
              <Pronunciation item={item} l1={l1} source={pronunciations} />
              <p lang={l1} className="text-lg">
                {item.translations[l1].join(", ")}
              </p>
              {status && status !== "saving" && <p lang={l1}>{TEXT[status][l1]}</p>}
            </div>
          );
        })}
        {word?.isNew && <p lang={l1}>{TEXT.newWord[l1]}</p>}
      </div>
      {word && (
        <div className="flex flex-wrap gap-3">
          {word.items
            .filter((item) => [undefined, "saving", "addFailed"].includes(statuses[item.id]))
            .map((item) => (
              <Button
                key={item.id}
                data-item={item.id}
                className="focus-visible:ring-ring"
                aria-disabled={statuses[item.id] === "saving"}
                onClick={() => onAdd(item)}
              >
                {word.items.length > 1 ? `Add card: ${germanForm(item)}` : "Add card"}
              </Button>
            ))}
          <Button variant="outline" className="focus-visible:ring-ring" onClick={onClose}>
            Close (Esc)
          </Button>
        </div>
      )}
    </section>
  );
}

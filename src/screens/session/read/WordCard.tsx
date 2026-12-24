import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { germanForm } from "@/engine/scheduler";
import type { L1 } from "@/ports/ai-gateway";
import type { AddResult } from "./addCard";
import { TEXT } from "./messages";

export type CardStatus = AddResult | "saving" | "addFailed";

interface WordCardProps {
  /** As written in the text, and the base words it may be. */
  written: string;
  bases: string[];
  items: VocabularyItem[];
  isNew: boolean;
  /** By item id. */
  statuses: Record<string, CardStatus>;
  l1: L1;
  onAdd(item: VocabularyItem): void;
  onClose(): void;
}

export function WordCard({ written, bases, items, isNew, statuses, l1, onAdd, onClose }: WordCardProps) {
  return (
    // Sticky, so that a word high up in a long text does not open its card out of sight.
    <section aria-label="Word" className="sticky bottom-0 flex w-full flex-col items-start gap-3 border-t bg-background py-4">
      <div role="status" className="flex flex-col gap-3">
        {items.length === 0 ? (
          <>
            <p lang="de" className="text-2xl font-semibold">
              {bases.join(", ") || written}
            </p>
            <p lang={l1}>{TEXT.noMeaning[l1]}</p>
          </>
        ) : (
          items.map((item) => {
            const status = statuses[item.id];
            return (
              <div key={item.id} className="flex flex-col items-start gap-1">
                <p lang="de" className="text-2xl font-semibold">
                  {germanForm(item)}
                </p>
                <p lang={l1} className="text-lg">
                  {item.translations[l1].join(", ")}
                </p>
                {status && status !== "saving" && <p lang={l1}>{TEXT[status][l1]}</p>}
              </div>
            );
          })
        )}
        {isNew && <p lang={l1}>{TEXT.newWord[l1]}</p>}
      </div>
      <div className="flex flex-wrap gap-3">
        {items
          .filter((item) => [undefined, "saving", "addFailed"].includes(statuses[item.id]))
          .map((item) => (
            <Button
              key={item.id}
              className="focus-visible:ring-ring"
              aria-disabled={statuses[item.id] === "saving"}
              onClick={() => onAdd(item)}
            >
              {items.length > 1 ? `Add card: ${germanForm(item)}` : "Add card"}
            </Button>
          ))}
        <Button variant="outline" className="focus-visible:ring-ring" onClick={onClose}>
          Close (Esc)
        </Button>
      </div>
    </section>
  );
}

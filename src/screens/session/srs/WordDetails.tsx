import { Pronunciation } from "@/components/Pronunciation";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { germanForm } from "@/engine/scheduler";
import type { L1 } from "@/ports/ai-gateway";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import { ignoreRepeat } from "./keys";

interface WordDetailsProps {
  item: VocabularyItem;
  l1: L1;
  pronunciations: PronunciationSource;
  /** Absent without a voice: then there is no play button. */
  onPlay?: (item: VocabularyItem) => void;
}

/** The whole card: the word with article and plural, what it means and a sentence with it. */
export function WordDetails({ item, l1, pronunciations, onPlay }: WordDetailsProps) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p id="srs-word" lang="de" className="text-4xl">
        {germanForm(item)}
      </p>
      <Pronunciation item={item} l1={l1} source={pronunciations} />
      <p id="srs-meaning" lang={l1} className="text-xl">
        {item.translations[l1].join(", ")}
      </p>
      <p lang="de" className="text-2xl">
        {item.example.de}
      </p>
      <p lang={l1} className="text-muted-foreground">
        {item.example[l1]}
      </p>
      {onPlay && (
        <Button
          type="button"
          variant="outline"
          className="focus-visible:ring-ring"
          onKeyDown={ignoreRepeat}
          onClick={() => onPlay(item)}
        >
          Play
        </Button>
      )}
    </div>
  );
}

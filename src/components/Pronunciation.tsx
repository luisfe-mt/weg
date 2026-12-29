import { useEffect, useState } from "react";
import type { VocabularyItem } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import type { PronunciationSource } from "@/ports/pronunciation-source";

const TEXT = {
  label: { en: "Pronunciation:", es: "Pronunciación:" },
  or: { en: "or", es: "o" },
};

interface PronunciationProps {
  item: VocabularyItem;
  l1: L1;
  source: PronunciationSource;
}

/** The IPA of a word, or nothing at all: a word without one needs no message. */
export function Pronunciation({ item, l1, source }: PronunciationProps) {
  const [found, setFound] = useState<{ id: string; ipa: readonly string[] }>();

  useEffect(() => {
    let left = false;
    source.of(item).then(
      (ipa) => !left && setFound({ id: item.id, ipa }),
      // Without the table the card is complete all the same.
      () => {},
    );
    return () => {
      left = true;
    };
  }, [item, source]);

  // Never the pronunciation of the word that was here before.
  if (found?.id !== item.id || found.ipa.length === 0) return null;
  return (
    <p className="text-lg text-muted-foreground">
      <span lang={l1} className="sr-only">
        {TEXT.label[l1]}{" "}
      </span>
      {found.ipa.map((ipa, i) => (
        <span key={ipa}>
          {i > 0 && <span lang={l1}> {TEXT.or[l1]} </span>}
          <span lang="de-fonipa">{ipa}</span>
        </span>
      ))}
    </p>
  );
}

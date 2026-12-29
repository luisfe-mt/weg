// How a vocabulary item is pronounced, in IPA as Wiktionary writes it (ADR 0007).
import type { VocabularyItem } from "@/content/types";

export interface PronunciationSource {
  /**
   * At most two transcriptions; two mean that neither is called the right one. Empty when
   * there is none. Rejects when the table cannot be loaded.
   */
  of(item: VocabularyItem): Promise<readonly string[]>;
}

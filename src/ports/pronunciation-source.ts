// How a vocabulary item is pronounced, in IPA as Wiktionary writes it (ADR 0007).
import type { VocabularyItem } from "@/content/types";

export interface PronunciationSource {
  /**
   * One transcription, or two where they differ in the stressed syllable. Empty when there
   * is none. Rejects when the table cannot be loaded.
   */
  of(item: VocabularyItem): Promise<readonly string[]>;
}

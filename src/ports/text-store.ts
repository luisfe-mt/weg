import type { IsoTime } from "./clock";

/** A generated reading text, kept for offline use. All strings are already sanitised. */
export interface StoredText {
  id: string;
  sublevelId: string;
  themeId: string;
  grammarPointId: string;
  title: string;
  text: string;
  /** Share of known words (0 to 1) when generated. It is checked again before a later showing. */
  coverage: number;
  model: string;
  promptVersion: string;
  createdAt: IsoTime;
}

export interface TextStore {
  /** The store assigns the id. */
  save(text: Omit<StoredText, "id">): Promise<StoredText>;
  /** Newest first. */
  list(filter: { sublevelId: string }): Promise<StoredText[]>;
}

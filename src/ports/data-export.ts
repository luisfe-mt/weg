import type { L1 } from "./ai-gateway";

/** The learner's own copy of their data, written to the Downloads folder. API keys are never in it. */
export interface DataExport {
  /** Every stored entry and setting, as JSON. Resolves to the path of the file. */
  json(): Promise<string>;
  /**
   * The learner's cards as a text file that Anki imports, meanings in `l1`. `skipped` counts the
   * cards of words the course no longer has; they are in the JSON export.
   */
  anki(l1: L1): Promise<{ path: string; cards: number; skipped: number }>;
  /**
   * Removes the database, recordings, models and saved API keys. Exported files stay. Resolves to
   * what could not be removed; when that is nothing, the app restarts.
   */
  deleteAll(): Promise<string[]>;
}

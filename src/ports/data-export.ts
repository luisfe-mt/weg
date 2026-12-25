import type { L1 } from "./ai-gateway";

/** The learner's own copy of their data, written to the Downloads folder. API keys are never in it. */
/** Something "delete all data" left behind. The screen words it. */
export interface Leftover {
  /** "old-keys": the list of addresses cannot be read, so keys nobody can name may remain. */
  kind: "key" | "folder" | "file" | "old-keys";
  /** The provider address or the path; empty for "old-keys". */
  name: string;
}

/** Why Rust wrote no file. A rejected export has it as the message of its Error. */
export type ExportFailure = "not-built" | "not-written";

export interface DataExport {
  /** Every stored entry and setting, as JSON. Resolves to the path of the file. */
  json(): Promise<string>;
  /**
   * The learner's cards as an Anki package (.apkg), meanings in `l1`. `skipped` counts the
   * cards of words the course no longer has; they are in the JSON export.
   */
  anki(l1: L1): Promise<{ path: string; cards: number; skipped: number }>;
  /**
   * Removes the database, recordings, models and saved API keys. Exported files stay. Resolves to
   * what could not be removed; when that is nothing, the app restarts. The database is closed
   * afterwards whatever happens, so only `restart` helps then. Rejects if nothing was deleted.
   */
  deleteAll(): Promise<Leftover[]>;
  restart(): Promise<void>;
}

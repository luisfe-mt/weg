import Database from "@tauri-apps/plugin-sql";

/** Must match the name the migrations are registered under in src-tauri/src/lib.rs. */
const DB_URL = "sqlite:weg.db";

let db: Promise<Database> | undefined;

/** The one SQLite connection. Loading it runs any pending migrations. */
export function getDb(): Promise<Database> {
  // A failed load is not kept, so the next call can try again.
  db ??= Database.load(DB_URL).catch((error: unknown) => {
    db = undefined;
    throw error;
  });
  return db;
}

import type { DataExport } from "../../ports/data-export";

export function createFakeDataExport(): DataExport {
  return {
    json: async () => "weg-data.json",
    deleteAll: async () => [],
    restart: async () => {},
    anki: async () => ({ path: "weg-anki.apkg", cards: 0, skipped: 0 }),
  };
}

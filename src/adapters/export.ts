// Gathers the data here, where the database is open. Rust only writes the file, to a folder and
// under a name that it chooses itself: no path ever comes from the WebView.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { GetDb } from "@/adapters/sqlite/database";
import { listSublevels } from "@/content/curriculum";
import type { VocabularyItem } from "@/content/types";
import { getDb } from "@/lib/db";
import { escapeHtml } from "@/lib/sanitize";
import type { L1 } from "@/ports/ai-gateway";
import type { DataExport } from "@/ports/data-export";
import type { ProviderSettings } from "@/ports/provider-settings";

/**
 * One fixed statement for each table: SQL is never built from a name. A test fails when a
 * migration adds a table that is not here. API keys are in no table.
 */
const TABLES = {
  app_meta: "SELECT * FROM app_meta",
  cards: "SELECT * FROM cards",
  reviews: "SELECT * FROM reviews",
  ledger: "SELECT * FROM ledger",
  known_lemmas: "SELECT * FROM known_lemmas",
  error_log: "SELECT * FROM error_log",
  texts: "SELECT * FROM texts",
  attempts: "SELECT * FROM attempts",
  gate_results: "SELECT * FROM gate_results",
  gate_scores: "SELECT * FROM gate_scores",
  ai_calls: "SELECT * FROM ai_calls",
};

/** A tab or a line break would end the field. */
const field = (text: string) => escapeHtml(text.replace(/\s+/g, " "));

function german(item: VocabularyItem): string {
  if (item.pos !== "noun") return item.lemma;
  const plural = item.plural === null ? "" : `, die ${item.plural}`;
  return `${item.pluralOnly ? "die" : item.article} ${item.lemma}${item.pluralOnly ? "" : plural}`;
}

export function createDataExport({
  provider,
  db = getDb,
  invoke = tauriInvoke,
  vocabulary = () => listSublevels().flatMap((sublevel) => sublevel.vocabulary),
  closeDb = async () => void (await (await getDb()).close()),
}: {
  provider: ProviderSettings;
  db?: GetDb;
  invoke?: typeof tauriInvoke;
  vocabulary?: () => VocabularyItem[];
  closeDb?: () => Promise<void>;
}): DataExport {
  const write = (kind: "json" | "anki", contents: string) =>
    invoke<string>("save_export", { kind, contents }).catch((reason: unknown) => {
      throw new Error(String(reason));
    });

  return {
    json: async () => {
      const connection = await db();
      const tables: Record<string, unknown> = {};
      // Rows as they are stored, so that one the app cannot read is still the learner's to keep.
      for (const [name, sql] of Object.entries(TABLES)) tables[name] = await connection.select(sql);
      const providerAddress = (await provider.getProvider()) ?? null;
      return write("json", JSON.stringify({ app: "Weg", providerAddress, tables }, null, 2));
    },

    deleteAll: async () => {
      // Windows does not delete a file that is open. If closing fails, Rust names the file as left.
      await closeDb().catch(() => {});
      return invoke<string[]>("delete_all_data").catch((reason: unknown) => {
        throw new Error(String(reason));
      });
    },

    anki: async (l1: L1) => {
      const cards = await (await db()).select<{ item_id: string; direction: string }[]>(
        "SELECT item_id, direction FROM cards ORDER BY item_id, direction",
      );
      const items = new Map(vocabulary().map((item) => [item.id, item]));
      const rows = cards.flatMap(({ item_id, direction }) => {
        const item = items.get(item_id);
        if (!item) return [];
        const meaning = field(item.translations[l1].join(", "));
        const word = `${field(german(item))}<br><i>${field(item.example.de)}</i>`;
        // The first column is the note's identity: importing again updates and does not double.
        const sides = direction === "production" ? [meaning, word] : [word, meaning];
        return [[field(`weg-${item_id}-${direction}`), ...sides].join("\t")];
      });
      const header = ["#separator:tab", "#html:true", "#deck:Weg", "#guid column:1"];
      const path = await write("anki", [...header, ...rows, ""].join("\n"));
      return { path, cards: rows.length, skipped: cards.length - rows.length };
    },
  };
}

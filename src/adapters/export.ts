// Gathers the data here, where the database is open. Rust only writes the file, to a folder and
// under a name that it chooses itself: no path ever comes from the WebView.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { GetDb } from "@/adapters/sqlite/database";
import { listSublevels } from "@/content/curriculum";
import type { VocabularyItem } from "@/content/types";
import { getDb } from "@/lib/db";
import { escapeHtml } from "@/lib/sanitize";
import type { L1 } from "@/ports/ai-gateway";
import type { DataExport, Leftover } from "@/ports/data-export";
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

/** One line of HTML: the text is escaped, so it can bring no tags of its own. */
const field = (text: string) => escapeHtml(text.replace(/\s+/g, " "));

function german(item: VocabularyItem): string {
  if (item.pos !== "noun") return item.lemma;
  const plural = item.plural === null ? "" : `, die ${item.plural}`;
  return `${item.pluralOnly ? "die" : item.article} ${item.lemma}${item.pluralOnly ? "" : plural}`;
}

/**
 * Words that mean the same would give the same question. The hint gives the first letters that
 * tell the word apart, and a dot for each other letter. Where that would take more than about
 * half of the word, it gives the first letter and each first letter that differs from another of
 * the words, and the card's example sentence in the learner's language.
 */
function hint(item: VocabularyItem, others: VocabularyItem[], l1: L1): { inline: string; below: string } {
  const word = item.lemma.toLowerCase();
  let shown = 1;
  while (shown < word.length && others.some((o) => o.lemma.toLowerCase().startsWith(word.slice(0, shown)))) shown++;
  // The word is the start of another: then the number of dots, or a noun's capital, has to do.
  if (shown === word.length) shown = 1;
  const half = Math.ceil(word.length / 2);
  /** The word with a dot for every letter but those at `at`. */
  const dotted = (at: Set<number>) => ` (${[...item.lemma].map((letter, i) => (at.has(i) ? letter : "·")).join("")})`;
  if (shown <= half) return { inline: dotted(new Set(Array.from({ length: shown }, (_, i) => i))), below: "" };
  const differing = others.map((o) => {
    const other = o.lemma.toLowerCase();
    return [...word].findIndex((letter, i) => letter !== other[i]);
  });
  // -1: the word is the start of that other one, and no letter of its own differs.
  const telling = new Set([0, ...differing.filter((i) => i >= 0)]);
  // A borrowed word can stand in the translation too, and must not give itself away there.
  const literal = item.lemma.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return { inline: dotted(telling.size <= half ? telling : new Set([0])), below: item.example[l1].replace(new RegExp(literal, "gi"), "…") };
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
      return invoke<Leftover[]>("delete_all_data").catch((reason: unknown) => {
        throw new Error(String(reason));
      });
    },

    restart: () => invoke("restart_app"),

    anki: async (l1: L1) => {
      const cards = await (await db()).select<{ item_id: string; direction: string }[]>(
        "SELECT item_id, direction FROM cards ORDER BY item_id, direction",
      );
      const course = vocabulary();
      const items = new Map(course.map((item) => [item.id, item]));
      // Of the whole course, so that a card does not change when the other word is learned.
      const sameMeaning = new Map<string, VocabularyItem[]>();
      for (const item of course) {
        const meaning = item.translations[l1].join(", ");
        sameMeaning.set(meaning, [...(sameMeaning.get(meaning) ?? []), item]);
      }
      const notes = cards.flatMap(({ item_id, direction }) => {
        const item = items.get(item_id);
        if (!item) return [];
        const text = item.translations[l1].join(", ");
        const others = (sameMeaning.get(text) ?? []).filter((other) => other.id !== item.id);
        const word = `${field(german(item))}<br><i>${field(item.example.de)}</i>`;
        const meaning = field(text);
        const { inline, below } = others.length ? hint(item, others, l1) : { inline: "", below: "" };
        const asked = field(text + inline) + (below && `<br><i>${field(below)}</i>`);
        const [front, back] = direction === "production" ? [asked, word] : [word, meaning];
        // Anki knows the card again by this id, so importing again updates and does not double.
        return [{ id: `weg-${item_id}-${direction}`, front, back }];
      });
      const path = await write("anki", JSON.stringify(notes));
      return { path, cards: notes.length, skipped: cards.length - notes.length };
    },
  };
}

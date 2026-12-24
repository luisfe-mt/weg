// Settings live in app_meta, one row per setting, the value written as JSON.
import { getDb } from "../../lib/db";
import type { L1 } from "../../ports/ai-gateway";
import type { Settings, SettingsStore } from "../../ports/settings-store";
import type { GetDb } from "./database";
import { readRow, type Reader } from "./rows";

const LANGUAGES: Record<L1, true> = { en: true, es: true };

/** How each stored value is checked. `r` reads an object that holds it under its own key. */
const DECODERS: { [K in keyof Settings]: (r: Reader) => Settings[K] } = {
  currentSublevelId: (r) => r.text("currentSublevelId"),
  explanationLanguage: (r) => r.oneOf("explanationLanguage", LANGUAGES),
  dailyMinutes: (r) => r.number("dailyMinutes"),
  offlineMode: (r) => r.boolean("offlineMode"),
  placement: (r) => {
    const p = readRow("app_meta", r.values.placement);
    return { sublevelId: p.text("sublevelId"), completedAt: p.time("completedAt") };
  },
  sessionProgress: (r) => {
    const p = readRow("app_meta", r.values.sessionProgress);
    const progress: Settings["sessionProgress"] = {
      day: p.text("day"),
      sublevelId: p.text("sublevelId"),
      blockIndex: p.integer("blockIndex"),
      secondsDone: p.number("secondsDone"),
    };
    if (p.values.shadowLines !== undefined) {
      progress.shadowLines = p.list("shadowLines").map((line) => {
        if (typeof line !== "string") throw p.fail("shadowLines", "a list of text");
        return line;
      });
    }
    return progress;
  },
  specVersionsSeen: (r) => {
    const seen = readRow("app_meta", r.values.specVersionsSeen);
    return Object.fromEntries(Object.keys(seen.values).map((id) => [id, seen.integer(id)]));
  },
};

export function createSettingsStore(db: GetDb = getDb): SettingsStore {
  return {
    get: async <K extends keyof Settings>(key: K) => {
      const rows = await (await db()).select<unknown[]>("SELECT value FROM app_meta WHERE key = $1", [key]);
      if (rows.length === 0) return undefined;
      const value = readRow("app_meta", rows[0]).json("value");
      return DECODERS[key](readRow("app_meta", { [key]: value }));
    },
    set: async (key, value) => {
      await (await db()).execute(
        `INSERT INTO app_meta (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        [key, JSON.stringify(value)],
      );
    },
  };
}

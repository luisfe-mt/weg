import { getDb } from "../../lib/db";
import type { Clock } from "../../ports/clock";
import type { LedgerEntry, LedgerStore, Skill } from "../../ports/ledger-store";
import type { GetDb } from "./database";
import { readRow, readRows, type OnDamaged } from "./rows";

/** No one stretch of time on task is longer than a day. A larger value is corrupt. */
export const MAX_ENTRY_SECONDS = 24 * 60 * 60;

const SKILLS: Record<Skill, true> = {
  srs: true,
  grammar: true,
  input: true,
  speaking: true,
  writing: true,
  gate: true,
  mensch: true,
};

/** Why an entry must not be counted, or null. The hour totals trust whatever `list` returns. */
function problemWith(skill: unknown, startedAt: unknown, seconds: unknown): string | null {
  if (typeof skill !== "string" || !Object.hasOwn(SKILLS, skill)) return "unknown skill";
  // Exactly as toISOString() writes it: Date.parse reads 30 February as 2 March.
  const time = typeof startedAt === "string" ? Date.parse(startedAt) : Number.NaN;
  if (Number.isNaN(time) || new Date(time).toISOString() !== startedAt) return "unreadable start time";
  if (typeof seconds !== "number" || !(seconds >= 0 && seconds <= MAX_ENTRY_SECONDS)) {
    return `seconds must be 0 to ${MAX_ENTRY_SECONDS}`;
  }
  return null;
}

const isDay = (day: unknown) => {
  const time = typeof day === "string" ? Date.parse(day) : Number.NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === day;
};

/** undefined for a row that is left out: one bad row must not stop the Today screen. */
function toEntry(row: unknown): LedgerEntry | undefined {
  const r = readRow("ledger", row);
  const { day, skill, started_at, seconds } = r.values;
  if (!isDay(day) || problemWith(skill, started_at, seconds)) return undefined;
  return {
    day: r.text("day"),
    startedAt: r.text("started_at"),
    seconds: r.integer("seconds"),
    sublevelId: r.text("sublevel_id"),
    skill: r.oneOf("skill", SKILLS),
  };
}

export function createLedgerStore(clock: Clock, db: GetDb = getDb, onDamaged?: OnDamaged): LedgerStore {
  return {
    append: async (entry) => {
      const problem = problemWith(entry.skill, entry.startedAt, entry.seconds);
      if (problem) throw new Error(`Ledger entry not saved: ${problem}`);
      await (await db()).execute(
        `INSERT INTO ledger (day, started_at, seconds, sublevel_id, skill)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          clock.localDay(new Date(entry.startedAt)).key,
          entry.startedAt,
          Math.round(entry.seconds),
          entry.sublevelId,
          entry.skill,
        ],
      );
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT day, started_at, seconds, sublevel_id, skill
           FROM ledger WHERE $1 IS NULL OR sublevel_id = $1 ORDER BY started_at, id`,
        [filter?.sublevelId ?? null],
      );
      return readRows(rows, toEntry, onDamaged).filter((entry) => {
        if (entry === undefined) onDamaged?.("ledger");
        return entry !== undefined;
      }) as LedgerEntry[];
    },
  };
}

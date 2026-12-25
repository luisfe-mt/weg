// Settings live in app_meta, one row per setting, the value written as JSON.
import { getDb } from "../../lib/db";
import type { L1 } from "../../ports/ai-gateway";
import type { CoachFailure, ShownCorrection, WritingState } from "../../ports/session";
import type { Settings, SettingsStore } from "../../ports/settings-store";
import type { GetDb } from "./database";
import { ERROR_TAGS, readRow, type Reader } from "./rows";

const LANGUAGES: Record<L1, true> = { en: true, es: true };

const BLOCKS = { srs: true, grammar: true, input: true, speak: true, write: true } as const;
const TAGS = { ...ERROR_TAGS, grammar: true } as Record<ShownCorrection["tag"], true>;
const STATUSES = { sure: true, unsure: true } as const;
const COACH_FAILURES: Record<CoachFailure, true> = {
  "role-blocked": true,
  "invalid-output": true,
  "budget-exceeded": true,
  offline: true,
  "no-key": true,
  "rate-limited": true,
  "key-refused": true,
  "provider-fault": true,
  "request-refused": true,
  settings: true,
  failed: true,
};

const obj = (value: unknown) => readRow("app_meta", value);

function toCorrection(value: unknown): ShownCorrection {
  const c = obj(value);
  const correction: ShownCorrection = {
    offset: c.integer("offset"),
    length: c.integer("length"),
    wrong: c.text("wrong"),
    tag: c.oneOf("tag", TAGS),
    status: c.oneOf("status", STATUSES),
    hint: c.text("hint"),
    rule: c.text("rule"),
  };
  if (c.values.right !== undefined) correction.right = c.text("right");
  if (c.values.languageToolSays !== undefined) {
    correction.languageToolSays = c.list("languageToolSays").map((other) => {
      const o = obj(other);
      return { wrong: o.text("wrong"), right: o.text("right") };
    });
  }
  return correction;
}

function toWriting(value: unknown): WritingState {
  const w = obj(value);
  const state: WritingState = {
    day: w.text("day"),
    sublevelId: w.text("sublevelId"),
    taskId: w.text("taskId"),
    at: w.time("at"),
    draft: w.text("draft"),
    checks: w.integer("checks"),
    revealed: w.boolean("revealed"),
    logged: w.boolean("logged"),
  };
  if (w.values.submitted !== undefined) state.submitted = w.text("submitted");
  if (w.values.feedback !== undefined) {
    const f = obj(w.values.feedback);
    state.feedback = {
      text: f.text("text"),
      shown: f.list("shown").map(toCorrection),
      more: f.integer("more"),
      unplaced: f.integer("unplaced"),
      toolFailed: f.boolean("toolFailed"),
      ...(f.values.coachFailure !== undefined && { coachFailure: f.oneOf("coachFailure", COACH_FAILURES) }),
    };
  }
  return state;
}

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
    if (p.values.summaries !== undefined) {
      const lines = obj(p.values.summaries);
      progress.summaries = Object.fromEntries(Object.keys(lines.values).map((i) => [i, lines.text(i)]));
    }
    return progress;
  },
  openVisit: (r) => {
    if (r.values.openVisit === null) return null;
    const v = obj(r.values.openVisit);
    return {
      kind: v.oneOf("kind", BLOCKS),
      sublevelId: v.text("sublevelId"),
      plannedMinutes: v.number("plannedMinutes"),
      needsConnection: v.boolean("needsConnection"),
      stretches: v.list("stretches").map((stretch) => {
        const s = obj(stretch);
        return { from: s.time("from"), to: s.time("to") };
      }),
    };
  },
  writing: (r) => toWriting(r.values.writing),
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

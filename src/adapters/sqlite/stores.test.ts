// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { AiCall } from "../../ports/ai-call-log";
import type { Attempt } from "../../ports/attempt-store";
import type { Card } from "../../ports/card-store";
import type { ErrorEntry } from "../../ports/error-log";
import type { LedgerEntry } from "../../ports/ledger-store";
import type { Review } from "../../ports/review-log";
import type { Settings } from "../../ports/settings-store";
import type { StoredText } from "../../ports/text-store";
import { createFixedClock } from "../../test/fakes/clock";
import { createAiCallLog } from "./ai-call-log";
import { createAttemptStore } from "./attempt-store";
import { createCardStore } from "./card-store";
import type { GetDb } from "./database";
import { createErrorLog } from "./error-log";
import { createKnownLemmas } from "./known-lemmas";
import { createLedgerStore, MAX_ENTRY_SECONDS } from "./ledger-store";
import { createReviewLog } from "./review-log";
import { MalformedRowError } from "./rows";
import { createSettingsStore } from "./settings-store";
import { createTestDb, createRowsDb } from "./test-db";
import { createTextStore } from "./text-store";

const AT = "2026-01-15T09:00:00.000Z";
const LATER = "2026-01-16T09:00:00.000Z";
// Text that would break a statement built by joining strings.
const NASTY = `'); DROP TABLE cards; -- "`;

const card: Card = {
  itemId: NASTY,
  direction: "production",
  lemma: "Wohnung",
  state: "review",
  due: AT,
  stability: 3,
  difficulty: 5.5,
  scheduledDays: 3,
  learningSteps: 0,
  reps: 2,
  lapses: 1,
  lastReview: AT,
  suspended: false,
};
const review: Review = {
  itemId: NASTY,
  direction: "production",
  rating: "good",
  at: AT,
  day: "2026-01-15",
  answeredBy: "typed",
  previousState: "new",
};
const entry: LedgerEntry = { day: "2026-01-15", startedAt: AT, seconds: 60, sublevelId: "A2.2", skill: "srs" };
const error: ErrorEntry = {
  at: AT,
  source: "coach",
  sublevelId: "A2.2",
  tags: ["case", "gender"],
  grammarPointId: "g-dative",
  itemId: "v-wohnung",
  wrong: NASTY,
  right: "der Wohnung",
};
const text: Omit<StoredText, "id"> = {
  sublevelId: "A2.2",
  themeId: "t-home",
  grammarPointId: "g-dative",
  title: "Die Wohnung",
  text: NASTY,
  coverage: 0.97,
  model: "m",
  promptVersion: "1",
  createdAt: AT,
};
const attempt: Omit<Attempt, "id"> = {
  at: AT,
  sublevelId: "A2.2",
  kind: "writing",
  taskId: "w-1",
  response: NASTY,
  audioPath: "audio/1.wav",
  feedback: {
    corrections: [{ wrong: "a", right: "b", hint: "h", rule: "r", tag: "case", sure: false }],
    moreCount: 2,
  },
};
const call: AiCall = {
  at: AT,
  role: "coach",
  model: "m",
  promptVersion: "1",
  promptTokens: 10,
  completionTokens: 20,
  latencyMs: 1234,
  costEstimate: 0.002,
};

describe("card store", () => {
  it("saves and reads back a card, binding every value", async () => {
    const t = createTestDb();
    const store = createCardStore(t.db);
    await store.save([card]);
    expect(await store.get(NASTY, "production")).toEqual(card);
    expect(await store.get(NASTY, "recognition")).toBeUndefined();
    expect(t.calls[0]).toMatchObject({ method: "execute", params: [JSON.stringify([card])] });
    expect(t.calls[0]?.sql).toContain("FROM json_each($1) WHERE true ON CONFLICT (item_id, direction) DO UPDATE SET");
    expect(t.calls[1]).toMatchObject({ method: "select", params: [NASTY, "production"] });
    expect(t.calls[1]?.sql).toMatch(/FROM cards WHERE item_id = \$1 AND direction = \$2$/);
  });

  it("updates every field of a card that already has a review", async () => {
    const t = createTestDb();
    const store = createCardStore(t.db);
    await store.save([card]);
    await createReviewLog(t.db).append(review);
    const changed: Card = {
      ...card,
      lemma: "Haus",
      state: "relearning",
      due: LATER,
      stability: 1.25,
      difficulty: 7,
      scheduledDays: 1,
      learningSteps: 1,
      reps: 3,
      lapses: 2,
      lastReview: null,
      suspended: true,
    };
    await store.save([changed]);
    expect(await store.all()).toEqual([changed]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: [] });
    expect(t.calls.at(-1)?.sql).toMatch(/FROM cards ORDER BY item_id, direction$/);
  });

  it("saves none of a batch when one card is refused", async () => {
    const t = createTestDb();
    const store = createCardStore(t.db);
    await expect(store.save([card, { ...card, itemId: "b", state: "gone" as Card["state"] }])).rejects.toThrow();
    expect(await store.all()).toEqual([]);
  });

  it("lists due cards, earliest first, without suspended or later ones", async () => {
    const t = createTestDb();
    const store = createCardStore(t.db);
    await store.save([
      { ...card, itemId: "b", due: AT },
      { ...card, itemId: "a", due: "2026-01-14T09:00:00.000Z" },
      { ...card, itemId: "later", due: LATER },
      { ...card, itemId: "off", suspended: true },
    ]);
    expect((await store.due(AT)).map((c) => c.itemId)).toEqual(["a", "b"]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: [AT] });
    expect(t.calls.at(-1)?.sql).toMatch(/WHERE suspended = 0 AND due <= \$1 ORDER BY due, item_id, direction$/);
  });
});

describe("review log", () => {
  it("appends and lists oldest first, from a time on", async () => {
    const t = createTestDb();
    await createCardStore(t.db).save([card]);
    const log = createReviewLog(t.db);
    await log.append({ ...review, at: LATER });
    await log.append(review);
    expect(t.calls.at(-1)).toMatchObject({
      method: "execute",
      params: [NASTY, "production", "good", AT, "2026-01-15", "typed", "new"],
    });
    expect(t.calls.at(-1)?.sql).toMatch(/^INSERT INTO reviews .* VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7\)$/);
    expect(await log.list()).toEqual([review, { ...review, at: LATER }]);
    expect(t.calls.at(-1)?.params).toEqual([""]);
    expect(await log.list({ since: LATER })).toEqual([{ ...review, at: LATER }]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: [LATER] });
    expect(t.calls.at(-1)?.sql).toMatch(/FROM reviews WHERE at >= \$1 ORDER BY at, id$/);
  });

  it("refuses a review of a card that was never saved", async () => {
    await expect(createReviewLog(createTestDb().db).append(review)).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("ledger store", () => {
  const clock = createFixedClock();

  it("stores the local day and whole seconds", async () => {
    const t = createTestDb();
    const store = createLedgerStore(clock, t.db);
    // 23:30 UTC is already the next day at UTC+1.
    const startedAt = "2026-01-15T23:30:00.000Z";
    await store.append({ ...entry, startedAt, seconds: 59.6 });
    expect(t.calls[0]).toMatchObject({ method: "execute", params: ["2026-01-16", startedAt, 60, "A2.2", "srs"] });
    expect(t.calls[0]?.sql).toMatch(/^INSERT INTO ledger .* VALUES \(\$1, \$2, \$3, \$4, \$5\)$/);
    expect(await store.list()).toEqual([{ ...entry, day: "2026-01-16", startedAt, seconds: 60 }]);
    expect(t.calls[1]).toMatchObject({ method: "select", params: [null] });
  });

  it("keeps the day of an entry when the time zone changes", async () => {
    const t = createTestDb();
    await createLedgerStore(clock, t.db).append({ ...entry, startedAt: "2026-01-15T23:30:00.000Z" });
    const inAmerica = createLedgerStore(createFixedClock(undefined, -300), t.db);
    expect((await inAmerica.list()).map((e) => e.day)).toEqual(["2026-01-16"]);
  });

  it("lists oldest first, for one sublevel or all", async () => {
    const t = createTestDb();
    const store = createLedgerStore(clock, t.db);
    const later = { ...entry, day: clock.localDay(new Date(LATER)).key, startedAt: LATER };
    const other = { ...entry, sublevelId: "B1.1" };
    await store.append(later);
    await store.append(other);
    await store.append(entry);
    expect(await store.list()).toEqual([other, entry, later]);
    expect(await store.list({ sublevelId: "A2.2" })).toEqual([entry, later]);
    expect(t.calls.at(-1)?.params).toEqual(["A2.2"]);
    expect(t.calls.at(-1)?.sql).toMatch(/FROM ledger WHERE \$1 IS NULL OR sublevel_id = \$1 ORDER BY started_at, id$/);
  });

  it("accepts an entry of exactly the longest length", async () => {
    const store = createLedgerStore(clock, createTestDb().db);
    await store.append({ ...entry, seconds: MAX_ENTRY_SECONDS });
    expect(await store.list()).toHaveLength(1);
  });

  const good = { day: "2026-01-15", started_at: AT, seconds: 60, sublevel_id: "A2.2", skill: "srs" };

  it.each([
    ["an unknown skill", { skill: "chess" }],
    ["a start time that cannot be parsed", { started_at: "yesterday" }],
    ["a day that does not exist", { started_at: "2026-02-30T10:00:00.000Z" }],
    ["negative seconds", { seconds: -1 }],
    ["more than a day of seconds", { seconds: MAX_ENTRY_SECONDS + 1 }],
    ["a stored day that cannot be read", { day: "today" }],
    ["a stored day that does not exist", { day: "2026-02-30" }],
  ])("leaves out a row with %s", async (_name, change) => {
    const store = createLedgerStore(clock, createRowsDb([{ ...good, ...change }, good]));
    expect(await store.list()).toEqual([entry]);
  });

  it.each([
    ["an unknown skill", { skill: "chess" as LedgerEntry["skill"] }],
    ["a start time that cannot be parsed", { startedAt: "yesterday" }],
    ["a day that does not exist", { startedAt: "2026-02-30T10:00:00.000Z" }],
    ["a start time not written as toISOString writes it", { startedAt: "2026-01-15T10:00:00+01:00" }],
    ["negative seconds", { seconds: -1 }],
    ["more than a day of seconds", { seconds: MAX_ENTRY_SECONDS + 1 }],
    ["seconds that are no number", { seconds: Number.NaN }],
  ])("refuses to append an entry with %s", async (_name, change) => {
    const t = createTestDb();
    await expect(createLedgerStore(clock, t.db).append({ ...entry, ...change })).rejects.toThrow(
      /Ledger entry not saved/,
    );
    expect(t.calls).toEqual([]);
  });
});

describe("error log", () => {
  it("adds and lists oldest first, leaving out absent fields", async () => {
    const t = createTestDb();
    const log = createErrorLog(t.db);
    const bare: ErrorEntry = { at: LATER, source: "srs", sublevelId: "A2.2", tags: [], wrong: "", right: "b" };
    await log.add([bare, error]);
    expect(t.calls[0]).toMatchObject({ method: "execute", params: [JSON.stringify([bare, error])] });
    expect(t.calls[0]?.sql).toMatch(/^INSERT INTO error_log .* FROM json_each\(\$1\)$/);
    const listed = await log.list();
    expect(listed).toStrictEqual([error, bare]);
    expect(await log.list({ since: LATER })).toStrictEqual([bare]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: [LATER] });
    expect(t.calls.at(-1)?.sql).toMatch(/FROM error_log WHERE at >= \$1 ORDER BY at, id$/);
  });
});

describe("error log, unconfirmed entries", () => {
  it("keeps the mark, and has none on the others", async () => {
    const t = createTestDb();
    const log = createErrorLog(t.db);
    const unconfirmed: ErrorEntry = { ...error, at: LATER, right: "", unconfirmed: true };
    await log.add([error, unconfirmed]);
    expect(await log.list()).toStrictEqual([error, unconfirmed]);
  });
});

describe("text store", () => {
  it("assigns string ids and lists one sublevel, newest first", async () => {
    const t = createTestDb();
    const store = createTextStore(t.db);
    const first = await store.save(text);
    const second = await store.save({ ...text, createdAt: LATER });
    await store.save({ ...text, sublevelId: "B1.1" });
    expect(first).toEqual({ ...text, id: "1" });
    expect(t.calls[0]).toMatchObject({
      method: "execute",
      params: ["A2.2", "t-home", "g-dative", "Die Wohnung", NASTY, 0.97, "m", "1", AT],
    });
    expect(t.calls[0]?.sql).toMatch(/^INSERT INTO texts .*\$8, \$9\)$/);
    expect(await store.list({ sublevelId: "A2.2" })).toEqual([second, first]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: ["A2.2"] });
    expect(t.calls.at(-1)?.sql).toMatch(/FROM texts WHERE sublevel_id = \$1 ORDER BY created_at DESC, id DESC$/);
  });

  it("fails when the database returns no id", async () => {
    await expect(createTextStore(createRowsDb([])).save(text)).rejects.toThrow("no id");
  });
});

describe("attempt store", () => {
  it("assigns string ids and keeps feedback and audio path", async () => {
    const t = createTestDb();
    const store = createAttemptStore(t.db);
    const saved = await store.save(attempt);
    expect(saved).toEqual({ ...attempt, id: "1" });
    expect(t.calls[0]).toMatchObject({
      method: "execute",
      params: [AT, "A2.2", "writing", "w-1", NASTY, JSON.stringify(attempt.feedback), "audio/1.wav"],
    });
    expect(t.calls[0]?.sql).toMatch(/^INSERT INTO attempts .* VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7\)$/);
    expect(await store.list()).toStrictEqual([saved]);
  });

  it("keeps no feedback apart from nothing wrong, and filters", async () => {
    const t = createTestDb();
    const store = createAttemptStore(t.db);
    const none = await store.save({
      at: LATER,
      sublevelId: "A2.2",
      kind: "retell",
      taskId: "r",
      response: "",
      feedback: null,
    });
    const clean = await store.save({ ...attempt, feedback: { corrections: [], moreCount: 0 } });
    const other = await store.save({ ...attempt, sublevelId: "B1.1" });
    expect(t.calls[0]?.params.slice(5)).toEqual([null, null]);
    expect(await store.list()).toStrictEqual([clean, other, none]);
    expect(await store.list({ sublevelId: "A2.2" })).toStrictEqual([clean, none]);
    expect(await store.list({ kind: "retell" })).toStrictEqual([none]);
    expect(await store.list({ sublevelId: "B1.1", kind: "retell" })).toEqual([]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: ["B1.1", "retell"] });
    expect(t.calls.at(-1)?.sql).toMatch(
      /FROM attempts WHERE \(\$1 IS NULL OR sublevel_id = \$1\) AND \(\$2 IS NULL OR kind = \$2\) ORDER BY at, id$/,
    );
  });

  it("fails when the database returns no id", async () => {
    await expect(createAttemptStore(createRowsDb([])).save(attempt)).rejects.toThrow("no id");
  });
});

describe("known lemmas", () => {
  it("adds each lemma once", async () => {
    const t = createTestDb();
    const known = createKnownLemmas(t.db);
    await known.add(["gehen", NASTY, "gehen"]);
    await known.add(new Set(["gehen", "Haus"]));
    expect(await known.all()).toEqual(new Set(["gehen", NASTY, "Haus"]));
    await known.remove([NASTY, "Haus", "nicht da"]);
    expect(await known.all()).toEqual(new Set(["gehen"]));
    expect(t.calls[0]).toMatchObject({ method: "execute", params: [JSON.stringify(["gehen", NASTY, "gehen"])] });
    expect(t.calls[0]?.sql).toBe(
      "INSERT INTO known_lemmas (lemma) SELECT value FROM json_each($1) WHERE true ON CONFLICT (lemma) DO NOTHING",
    );
    expect(t.calls.at(-1)).toEqual({
      method: "select",
      sql: "SELECT lemma FROM known_lemmas WHERE status = $1",
      params: ["known"],
    });
  });
});

describe("a damaged gate run", () => {
  it("stays an error, so that it never reads as a gate not yet started", async () => {
    const t = createTestDb();
    await t.db().then((db) => db.execute("INSERT INTO app_meta (key, value) VALUES ($1, $2)", ["gateRun", "{"]));
    await expect(createSettingsStore(t.db, () => {}).get("gateRun")).rejects.toThrow();
  });
});

describe("settings store", () => {
  const settings: Settings = {
    currentSublevelId: NASTY,
    explanationLanguage: "es",
    dailyMinutes: 45,
    offlineMode: true,
    placement: { sublevelId: "A2.2", completedAt: AT },
    sessionProgress: { day: "2026-01-15", sublevelId: "A2.2", blockIndex: 2, secondsDone: 90, shadowLines: [NASTY], summaries: { "0": NASTY } },
    openVisit: { kind: "grammar", sublevelId: "A2.2", plannedMinutes: 12, needsConnection: false, stretches: [{ from: AT, to: AT }] },
    writing: {
      day: "2026-01-15",
      sublevelId: "A2.2",
      taskId: "t",
      at: AT,
      draft: NASTY,
      submitted: NASTY,
      checks: 1,
      revealed: false,
      logged: true,
      loggedMistakes: ["case der Mann"],
      feedback: {
        text: NASTY,
        more: 1,
        unplaced: 0,
        toolFailed: false,
        coachFailure: "offline",
        shown: [
          { offset: 0, length: 3, wrong: NASTY, tag: "grammar", status: "unsure", hint: "h", right: "", rule: "r", languageToolSays: [{ wrong: "a", right: "b" }] },
        ],
      },
    },
    gateRun: {
      sublevelId: "A2.2",
      gateId: "gate-a2-2",
      tasks: {
        w: { startedAt: AT, handedInAt: AT, seenAt: AT, technicalFailure: true, text: NASTY, keyed: { q: NASTY }, plays: 2, recordings: [{ path: NASTY }, { path: "p", text: NASTY, confidence: "unsure", confirmed: false }] },
      },
    },
    specVersionsSeen: { "A2.2": 3 },
    practiceWriting: { day: "2026-01-15", sublevelId: "A2.2", taskId: "p", at: AT, draft: NASTY, checks: 0, revealed: false, logged: false },
  };

  it.each(Object.keys(settings) as (keyof Settings)[])("sets, replaces and gets %s", async (key) => {
    const t = createTestDb();
    const store = createSettingsStore(t.db);
    expect(await store.get(key)).toBeUndefined();
    await store.set(key, settings[key]);
    await store.set(key, settings[key]);
    expect(await store.get(key)).toEqual(settings[key]);
    expect(t.calls[1]).toMatchObject({ method: "execute", params: [key, JSON.stringify(settings[key])] });
    expect(t.calls[1]?.sql).toBe(
      "INSERT INTO app_meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    );
    expect(t.calls.at(-1)).toEqual({ method: "select", sql: "SELECT value FROM app_meta WHERE key = $1", params: [key] });
  });

  it.each<[keyof Settings, string]>([
    ["currentSublevelId", "not json"],
    ["currentSublevelId", "1"],
    ["explanationLanguage", '"de"'],
    ["dailyMinutes", '"45"'],
    ["offlineMode", "1"],
    ["placement", "null"],
    ["placement", '{"sublevelId":"A2.2","completedAt":"soon"}'],
    ["sessionProgress", '{"day":"2026-01-15","sublevelId":"A2.2","blockIndex":1.5,"secondsDone":0}'],
    ["sessionProgress", '{"day":"2026-01-15","blockIndex":1,"secondsDone":0}'],
    ["sessionProgress", '{"day":"2026-01-15","sublevelId":"A2.2","blockIndex":1,"secondsDone":0,"shadowLines":[1]}'],
    ["sessionProgress", '{"day":"2026-01-15","sublevelId":"A2.2","blockIndex":1,"secondsDone":0,"summaries":{"0":1}}'],
    ["openVisit", '{"kind":"talk","sublevelId":"A2.2","plannedMinutes":1,"needsConnection":false,"stretches":[]}'],
    ["openVisit", '{"kind":"srs","sublevelId":"A2.2","plannedMinutes":1,"needsConnection":false,"stretches":[{"from":"soon","to":"soon"}]}'],
    ["writing", '{"day":"d","sublevelId":"A2.2","taskId":"t","at":"2026-01-15T09:00:00.000Z","draft":1,"checks":0,"revealed":false,"logged":false}'],
    ["writing", '{"day":"d","sublevelId":"A2.2","taskId":"t","at":"2026-01-15T09:00:00.000Z","draft":"","checks":0,"revealed":false,"logged":false,"feedback":{"text":"","shown":[{"offset":0}],"more":0,"unplaced":0,"toolFailed":false}}'],
    ["practiceWriting", '{"day":"d","sublevelId":"A2.2","taskId":"t","at":"2026-01-15T09:00:00.000Z","draft":1,"checks":0,"revealed":false,"logged":false}'],
    ["specVersionsSeen", '{"A2.2":"3"}'],
    ["specVersionsSeen", "[1]"],
  ])("rejects a malformed %s: %s", async (key, value) => {
    const get = createSettingsStore(createRowsDb([{ value }])).get(key);
    await expect(get).rejects.toThrow(MalformedRowError);
    await expect(get).rejects.toMatchObject({ table: "app_meta" });
  });
});

describe("AI call log", () => {
  it("adds and lists oldest first, rounding the latency", async () => {
    const t = createTestDb();
    const log = createAiCallLog(t.db);
    const transcribe: AiCall = {
      at: LATER,
      role: "transcribe",
      model: "w",
      promptVersion: null,
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 5,
    };
    await log.add(transcribe);
    await log.add({ ...call, latencyMs: 1233.7 });
    expect(t.calls[1]).toMatchObject({ method: "execute", params: [AT, "coach", "m", "1", 10, 20, 1234, 0.002] });
    expect(t.calls[1]?.sql).toMatch(/^INSERT INTO ai_calls .*\$7, \$8\)$/);
    expect(await log.list()).toStrictEqual([call, transcribe]);
    expect(await log.list({ since: LATER })).toStrictEqual([transcribe]);
    expect(t.calls.at(-1)).toMatchObject({ method: "select", params: [LATER] });
    expect(t.calls.at(-1)?.sql).toMatch(/FROM ai_calls WHERE at >= \$1 ORDER BY at, id$/);
  });
});

describe("malformed rows", () => {
  const correction = { wrong: "a", right: "b", hint: "h", rule: "r", sure: true };
  const feedback = (change: object) => JSON.stringify({ corrections: [correction], moreCount: 0, ...change });

  // For each table: how to read it, a good row, and values each column must refuse.
  const tables: [string, (db: GetDb) => Promise<unknown>, Record<string, unknown>, Record<string, unknown[]>][] = [
    [
      "cards",
      (db) => createCardStore(db).all(),
      {
        item_id: "a",
        direction: "production",
        lemma: "a",
        state: "new",
        due: AT,
        stability: 0,
        difficulty: 0,
        scheduled_days: 0,
        learning_steps: 0,
        reps: 0,
        lapses: 0,
        last_review: null,
        suspended: 0,
      },
      {
        item_id: [1, null],
        direction: ["both"],
        lemma: [null],
        state: ["toString"],
        due: ["2026-01-15", "soon"],
        stability: ["1"],
        difficulty: [null],
        scheduled_days: [1.5],
        learning_steps: ["1"],
        reps: [1.5],
        lapses: [null],
        last_review: ["soon"],
        suspended: [2, "0"],
      },
    ],
    [
      "reviews",
      (db) => createReviewLog(db).list(),
      {
        item_id: "a",
        direction: "production",
        rating: "good",
        at: AT,
        day: "2026-01-15",
        answered_by: "self",
        previous_state: "new",
      },
      {
        item_id: [1],
        direction: ["both"],
        rating: ["great"],
        at: ["soon"],
        day: [null],
        answered_by: ["guess"],
        previous_state: ["gone"],
      },
    ],
    [
      "ledger",
      (db) => createLedgerStore(createFixedClock(), db).list(),
      { day: "2026-01-15", started_at: AT, seconds: 1, sublevel_id: "A2.2", skill: "srs" },
      { sublevel_id: [1], seconds: [1.5] },
    ],
    [
      "error_log",
      (db) => createErrorLog(db).list(),
      {
        at: AT,
        source: "srs",
        sublevel_id: "A2.2",
        tags: "[]",
        grammar_point_id: null,
        item_id: null,
        wrong: "",
        right: "",
      },
      {
        at: ["soon"],
        source: ["gossip"],
        sublevel_id: [1],
        tags: ["x", "{}", '["rude"]', "[1]"],
        grammar_point_id: [1],
        item_id: [1],
        wrong: [null],
        right: [null],
      },
    ],
    [
      "texts",
      (db) => createTextStore(db).list({ sublevelId: "A2.2" }),
      {
        id: 1,
        sublevel_id: "A2.2",
        theme_id: "t",
        grammar_point_id: "g",
        title: "t",
        text: "t",
        coverage: 1,
        model: "m",
        prompt_version: "1",
        created_at: AT,
      },
      {
        id: ["1"],
        sublevel_id: [1],
        theme_id: [1],
        grammar_point_id: [1],
        title: [null],
        text: [null],
        coverage: [-0.1, 1.1, "1"],
        model: [null],
        prompt_version: [1],
        created_at: ["soon"],
      },
    ],
    [
      "attempts",
      (db) => createAttemptStore(db).list(),
      {
        id: 1,
        at: AT,
        sublevel_id: "A2.2",
        kind: "writing",
        task_id: "w",
        response: "",
        feedback: feedback({}),
        audio_path: null,
      },
      {
        id: ["1"],
        at: ["soon"],
        sublevel_id: [1],
        kind: ["song"],
        task_id: [1],
        response: [null],
        feedback: [
          "x",
          "[]",
          feedback({ corrections: {} }),
          feedback({ moreCount: "0" }),
          ...["wrong", "right", "hint", "rule", "sure", "tag"].map((field) =>
            feedback({ corrections: [{ ...correction, [field]: 1 }] }),
          ),
        ],
        audio_path: [1],
      },
    ],
    [
      "known_lemmas",
      async (db) => createKnownLemmas(db).all(),
      { lemma: "gehen" },
      { lemma: [1] },
    ],
    [
      "ai_calls",
      (db) => createAiCallLog(db).list(),
      {
        at: AT,
        role: "coach",
        model: "m",
        prompt_version: null,
        prompt_tokens: 0,
        completion_tokens: 0,
        latency_ms: 0,
        cost_estimate: null,
      },
      {
        at: ["soon"],
        role: ["poet"],
        model: [1],
        prompt_version: [1],
        prompt_tokens: [1.5],
        completion_tokens: ["1"],
        latency_ms: [null],
        cost_estimate: ["1"],
      },
    ],
  ];

  it.each(tables)("in %s raise an error naming the table", async (table, read, good, bad) => {
    await expect(read(createRowsDb([good]))).resolves.toBeDefined();
    await expect(read(createRowsDb(["row"]))).rejects.toMatchObject({ table });
    for (const [column, values] of Object.entries(bad)) {
      for (const value of values) {
        const result = read(createRowsDb([{ ...good, [column]: value }]));
        await expect(result, `${column} = ${String(value)}`).rejects.toMatchObject({
          name: "MalformedRowError",
          table,
        });
      }
    }
  });
});

describe("card store, addNew", () => {
  it("inserts missing cards and leaves a stored one as it is", async () => {
    const store = createCardStore(createTestDb().db);
    const card: Card = {
      itemId: "v-1", direction: "production", lemma: "Amt", state: "review", due: AT, stability: 1, difficulty: 1,
      scheduledDays: 1, learningSteps: 0, reps: 3, lapses: 0, lastReview: AT, suspended: false,
    };
    await store.addNew([card]);
    await store.addNew([{ ...card, state: "new", reps: 0 }, { ...card, itemId: "v-2" }]);
    expect(await store.all()).toEqual([card, { ...card, itemId: "v-2" }]);
  });
});

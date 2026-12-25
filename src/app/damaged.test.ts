// @vitest-environment node
// A stored entry that cannot be read is left where it is, and the app goes on without it (#146).
import { describe, expect, it } from "vitest";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { loadLesson, SublevelUnreadable } from "@/screens/session/loadLesson";
import { loadQueue } from "@/screens/session/srs/load";
import { createFixedClock } from "@/test/fakes/clock";
import { createServices } from "./services";

const PROGRESS = '{"day":"2026-01-15","sublevelId":"A2.2","blockIndex":2,"secondsDone":0,"shadowLines":[1]}';

function world() {
  const t = createTestDb();
  const clock = createFixedClock();
  const services = createServices({ db: t.db, clock });
  const all = (sql: string) => t.sqlite.prepare(sql).all() as Record<string, unknown>[];
  return { ...t, services, clock, all };
}
const setting = (w: ReturnType<typeof world>, key: string, value: string) =>
  w.sqlite.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?)").run(key, value);

describe("a damaged setting", () => {
  it("does not stop the start, is reported, and is kept under another key", async () => {
    const w = world();
    setting(w, "sessionProgress", PROGRESS);
    const lesson = await loadLesson(w.services);
    expect(lesson.progress).toBeUndefined();
    await loadLesson(w.services);
    expect(w.services.damaged!()).toEqual(["app_meta"]);
    await w.services.settings.set("sessionProgress", { day: "2026-01-15", sublevelId: "A2.2", blockIndex: 0, secondsDone: 0 });
    const kept = w.all("SELECT value FROM app_meta WHERE key LIKE 'damaged:sessionProgress:%'");
    expect(kept).toEqual([{ value: PROGRESS }]);
  });

  it.each(["not json", '"fast"'])("reads as never set: %s", async (value) => {
    const w = world();
    setting(w, "dailyMinutes", value);
    expect(await w.services.settings.get("dailyMinutes")).toBeUndefined();
  });

  it("stays an error for offline mode, so that nothing is sent", async () => {
    const w = world();
    setting(w, "offlineMode", '"yes"');
    await expect(w.services.settings.get("offlineMode")).rejects.toThrow("app_meta");
    await w.services.settings.set("offlineMode", false);
    expect(await w.services.settings.get("offlineMode")).toBe(false);
  });
});

describe("a damaged current sublevel", () => {
  it("stops the start instead of standing in another sublevel, until one is chosen again", async () => {
    const w = world();
    setting(w, "currentSublevelId", "7");
    await expect(loadLesson(w.services)).rejects.toThrow(SublevelUnreadable);
    expect(w.all("SELECT count(*) AS n FROM cards")).toEqual([{ n: 0 }]);
    expect(w.services.damaged!()).toEqual(["app_meta"]);
    await w.services.settings.set("currentSublevelId", "A2.2");
    await expect(loadLesson(w.services)).resolves.toHaveProperty("plan");
  });
});

describe("a damaged row", () => {
  const AT = "2026-01-15T08:00:00.000Z";

  it.each([
    [
      "attempts",
      `INSERT INTO attempts (at, sublevel_id, kind, task_id, response) VALUES ('soon', 'A2.2', 'writing', 't', 'x')`,
      (w: ReturnType<typeof world>) => w.services.attempts.list(),
    ],
    [
      "error_log",
      `INSERT INTO error_log (at, source, sublevel_id, tags, wrong, "right") VALUES ('soon', 'srs', 'A2.2', '[]', 'x', 'y')`,
      (w: ReturnType<typeof world>) => w.services.errors.list(),
    ],
    [
      "texts",
      `INSERT INTO texts (sublevel_id, theme_id, grammar_point_id, title, text, coverage, model, prompt_version, created_at)
       VALUES ('A2.2', 't', 'g', 'T', 'x', 1, 'm', '1', 'soon')`,
      (w: ReturnType<typeof world>) => w.services.texts.list({ sublevelId: "A2.2" }),
    ],
    [
      "ledger",
      `INSERT INTO ledger (day, started_at, seconds, sublevel_id, skill) VALUES ('2026-01-15', 'soon', 1, 'A2.2', 'srs')`,
      (w: ReturnType<typeof world>) => w.services.ledger.list(),
    ],
  ])("of %s is left out, reported and left in place", async (table, insert, list) => {
    const w = world();
    w.sqlite.exec(insert);
    expect(await list(w)).toEqual([]);
    expect(w.services.damaged!()).toEqual([table]);
    expect(w.all(`SELECT count(*) AS n FROM ${table}`)).toEqual([{ n: 1 }]);
  });

  it("of reviews is left out and reported", async () => {
    const w = world();
    w.sqlite.exec(`INSERT INTO cards (item_id, direction, lemma, state, due, stability, difficulty, scheduled_days,
      learning_steps, reps, lapses) VALUES ('a', 'production', 'a', 'new', '${AT}', 0, 0, 0, 0, 0, 0);
      INSERT INTO reviews (item_id, direction, rating, at, day, answered_by, previous_state)
      VALUES ('a', 'production', 'good', 'soon', '2026-01-15', 'typed', 'new')`);
    expect(await w.services.reviews.list({ introducedOn: "2026-01-15" })).toEqual([]);
    expect(w.services.damaged!()).toEqual(["reviews"]);
  });

  it("of cards is never asked, never made again and never written over", async () => {
    const w = world();
    const lesson = await loadLesson(w.services);
    const first = await loadQueue(lesson.sublevel, w.services);
    const id = first.entries[0]!.item.id;
    w.sqlite.prepare("UPDATE cards SET due = 'soon', reps = 7 WHERE item_id = ?").run(id);
    const rows = () => w.all(`SELECT * FROM cards WHERE item_id = '${id}' ORDER BY direction`);
    const before = rows();
    const queue = await loadQueue(lesson.sublevel, w.services);
    expect(queue.entries.map((e) => e.item.id)).not.toContain(id);
    expect((await w.services.cards.get(id, "production"))?.suspended).toBe(true);
    expect(rows()).toEqual(before);
    expect(w.services.damaged!()).toEqual(["cards"]);
    await expect(loadLesson(w.services)).resolves.toHaveProperty("plan");
  });
});

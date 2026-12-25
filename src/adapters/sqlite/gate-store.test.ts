// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { NewGateResult } from "../../ports/gate-store";
import { createFakeGateStore } from "../../test/fakes/gate-store";
import { createGateStore } from "./gate-store";
import { MalformedRowError } from "./rows";
import { createRowsDb, createTestDb } from "./test-db";

// Text that would break a statement built by joining strings.
const NASTY = `'); DROP TABLE gate_results; -- "`;

const score: NewGateResult["scores"][number] = {
  taskId: "write-email",
  criterion: "grammar",
  band: 3,
  reason: NASTY,
  confidence: "low",
  model: "some-model",
  promptVersion: "2",
};
const sitting: NewGateResult = {
  at: "2026-01-15T09:00:00.000Z",
  sublevelId: "A2.2",
  totalPercent: 59.5,
  outcome: "needs-review",
  scores: [score, { ...score, criterion: "task", band: 4, confidence: "high" }],
};
const LATER = "2026-02-01T09:00:00.000Z";

describe.each([
  ["sqlite", () => createGateStore(createTestDb().db)],
  ["fake", createFakeGateStore],
])("gate store (%s)", (_, create) => {
  it("keeps every attempt, oldest first, per sublevel", async () => {
    const store = create();
    const second = await store.save({ ...sitting, at: LATER, totalPercent: 80, outcome: "pass" });
    const first = await store.save(sitting);
    const other = await store.save({ ...sitting, sublevelId: "A2.1", outcome: "fail", scores: [] });
    expect(first.id).not.toBe(second.id);
    expect(await store.list({ sublevelId: "A2.2" })).toEqual([first, second]);
    expect(await store.list({ sublevelId: "A2.1" })).toEqual([other]);
    expect(await store.list()).toHaveLength(3);
    expect(first).toEqual({ ...sitting, id: first.id });
  });

  it("adds a human rating beside the Examiner's band, on that score only", async () => {
    const store = create();
    const { id } = await store.save(sitting);
    await store.save({ ...sitting, at: LATER });
    await store.rate(id, { taskId: "write-email", criterion: "grammar" }, { humanBand: 1, raterNote: NASTY });
    const [first, second] = await store.list();
    expect(first?.scores).toEqual([{ ...score, humanBand: 1, raterNote: NASTY }, sitting.scores[1]]);
    expect(second?.scores).toEqual(sitting.scores);
    expect(first?.outcome).toBe("needs-review");

    // A later rating replaces the rating, and a note that was not given again goes.
    await store.rate(id, { taskId: "write-email", criterion: "grammar" }, { humanBand: 2 });
    expect((await store.list())[0]?.scores[0]).toEqual({ ...score, humanBand: 2 });
  });

  it("refuses a rating for a score that does not exist", async () => {
    const store = create();
    const { id } = await store.save(sitting);
    await expect(store.rate(id, { taskId: "write-email", criterion: "none" }, { humanBand: 1 })).rejects.toThrow();
    await expect(store.rate("none", { taskId: "write-email", criterion: "task" }, { humanBand: 1 })).rejects.toThrow();
  });
});

describe("the gate tables", () => {
  async function saved() {
    const t = createTestDb();
    await createGateStore(t.db).save(sitting);
    const count = (table: string) => t.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n;
    return { ...t, count };
  }

  it("write a result with all its scores or not at all", async () => {
    const t = createTestDb();
    const store = createGateStore(t.db);
    const bad = { ...sitting, scores: [score, { ...score, criterion: "task", band: 9 }] };
    await expect(store.save(bad)).rejects.toThrow();
    expect(await store.list()).toEqual([]);
  });

  it.each([
    "UPDATE gate_results SET outcome = 'pass'",
    "DELETE FROM gate_results",
    "INSERT OR REPLACE INTO gate_results SELECT * FROM gate_results",
    "UPDATE gate_scores SET band = 5",
    "UPDATE gate_scores SET confidence = 'high'",
    "DELETE FROM gate_scores",
    "INSERT OR REPLACE INTO gate_scores SELECT * FROM gate_scores",
  ])("refuse %s", async (sql) => {
    const t = await saved();
    expect(() => t.sqlite.exec(sql)).toThrow(/append-only|keeps what the Examiner said/);
    expect([t.count("gate_results"), t.count("gate_scores")]).toEqual([1, 2]);
  });

  it("are written with bound parameters", async () => {
    const t = await saved();
    await createGateStore(t.db).list({ sublevelId: NASTY });
    expect(t.calls.every((call) => !call.sql.includes("DROP"))).toBe(true);
  });

  it("leave out an unreadable result and report it", async () => {
    const row = { id: "a", at: sitting.at, sublevel_id: "A2.2", total_percent: 70, outcome: "passed", scores: "[]" };
    await expect(createGateStore(createRowsDb([row])).list()).rejects.toThrow(MalformedRowError);
    const onDamaged = vi.fn();
    expect(await createGateStore(createRowsDb([row]), onDamaged).list()).toEqual([]);
    expect(onDamaged).toHaveBeenCalledWith("gate_results");
  });
});

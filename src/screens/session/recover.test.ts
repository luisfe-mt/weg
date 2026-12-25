// @vitest-environment node
// What a closed window leaves in the database, and what the next start makes of it.
import { describe, expect, it } from "vitest";
import { createServices } from "@/app/services";
import { createTestDb } from "@/adapters/sqlite/test-db";
import type { OpenVisit, WritingState } from "@/ports/session";
import { createFixedClock } from "@/test/fakes/clock";
import { loadLesson } from "./loadLesson";
import { recover } from "./recover";

const world = () => createServices({ db: createTestDb().db, clock: createFixedClock() });

const at = (time: string) => `2026-01-15T${time}.000Z`;
const visit = (over: Partial<OpenVisit> = {}): OpenVisit => ({
  kind: "grammar",
  sublevelId: "A2.2",
  stretches: [{ from: at("08:00:00"), to: at("08:02:00") }],
  plannedMinutes: 12,
  needsConnection: false,
  ...over,
});
const writing = (over: Partial<WritingState> = {}): WritingState => ({
  day: "2026-01-15",
  sublevelId: "A2.2",
  taskId: "wt-a22-termin-verschieben",
  at: at("08:01:00"),
  draft: "Ich komme",
  checks: 0,
  revealed: false,
  logged: false,
  ...over,
});

describe("recover", () => {
  it("books the visit that was left open, once", async () => {
    const services = world();
    await services.settings.set("openVisit", visit());
    await recover(services);
    await recover(services);
    expect(await services.ledger.list()).toEqual([
      { day: at("08:00:00").slice(0, 10), startedAt: at("08:00:00"), seconds: 120, sublevelId: "A2.2", skill: "grammar" },
    ]);
    expect(await services.settings.get("openVisit")).toBeNull();
  });

  it("books nothing twice when the window closed right after the entry was written", async () => {
    const services = world();
    await services.ledger.append({ startedAt: at("08:00:00"), seconds: 90, sublevelId: "A2.2", skill: "grammar" });
    await services.settings.set("openVisit", visit());
    await recover(services);
    expect(await services.ledger.list()).toHaveLength(1);
  });

  it("books nothing for a block that could do nothing", async () => {
    const services = world();
    await services.settings.set("openVisit", visit({ kind: "input", needsConnection: true }));
    await recover(services);
    expect(await services.ledger.list()).toEqual([]);
  });

  it("stores a typed text as an attempt, once, and counts the writing time", async () => {
    const services = world();
    await services.settings.set("writing", writing());
    await services.settings.set("openVisit", visit({ kind: "write" }));
    await recover(services);
    await recover(services);
    expect(await services.attempts.list()).toMatchObject([
      { at: at("08:01:00"), kind: "writing", taskId: "wt-a22-termin-verschieben", response: "Ich komme", feedback: null },
    ]);
    expect((await services.ledger.list()).map((e) => [e.skill, e.seconds])).toEqual([["writing", 120]]);
  });

  it("stores no empty text", async () => {
    const services = world();
    await services.settings.set("writing", writing({ draft: " \n" }));
    await recover(services);
    expect(await services.attempts.list()).toEqual([]);
  });

  it("still books the time when the typed text cannot be read", async () => {
    const services = world();
    const get = services.settings.get;
    services.settings.get = (key) => (key === "writing" ? Promise.reject(new Error("damaged")) : get(key));
    await services.settings.set("openVisit", visit());
    await expect(recover(services)).resolves.toBeUndefined();
    expect(await services.ledger.list()).toHaveLength(1);
  });

  it("keeps the visit for the next start when the ledger cannot be written", async () => {
    const services = world();
    services.ledger.append = () => Promise.reject(new Error("disk full"));
    await services.settings.set("openVisit", visit());
    await expect(recover(services)).resolves.toBeUndefined();
    expect(await services.settings.get("openVisit")).toEqual(visit());
  });
});

// The rows as the version on main wrote them: no summaries, no writing state, no open visit.
describe("data from the version before this one", () => {
  it("loads, resumes at its block and gains nothing it did not have", async () => {
    const t = createTestDb();
    const insert = (key: string, value: unknown) =>
      t.sqlite.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?)").run(key, JSON.stringify(value));
    insert("sessionProgress", { day: "2026-01-15", sublevelId: "A2.2", blockIndex: 4, secondsDone: 60 });
    t.sqlite.exec(`INSERT INTO attempts (at, sublevel_id, kind, task_id, response, feedback)
      VALUES ('${at("08:00:00")}', 'A2.2', 'writing', 'wt-a22-termin-verschieben', 'Ich komme', NULL)`);
    const services = createServices({ db: t.db, clock: createFixedClock() });
    const lesson = await loadLesson(services);
    expect(lesson.plan.blocks.map((b) => b.done)).toEqual([true, true, true, true, false]);
    expect(lesson.progress?.secondsDone).toBe(60);
    expect(await services.attempts.list()).toHaveLength(1);
    expect(await services.ledger.list()).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Attempt } from "../ports/attempt-store";
import type { LedgerEntry, Skill } from "../ports/ledger-store";
import type { SessionProgress } from "../ports/session";
import { createFixedClock } from "../test/fakes/clock";
import { createSettingsStore } from "../test/fakes/stores";
import { currentSublevel, DEFAULT_SUBLEVEL_ID, MIN_GRAMMAR_SECONDS, todaysLesson, type LessonInput } from "./lesson";
import { planSession } from "./planner";

const a22 = getSublevel("A2.2");
const DAY_MS = 24 * 60 * 60 * 1000;
// 10:00 on 15 January 2026 in Germany.
const clock = createFixedClock();
const TODAY = "2026-01-15";

const ago = (days: number) => new Date(clock.now().getTime() - days * DAY_MS).toISOString();
const entry = (days: number, skill: Skill = "grammar", sublevelId = "A2.2", seconds = 600): LedgerEntry => ({
  day: clock.localDay(new Date(ago(days))).key,
  startedAt: ago(days),
  seconds,
  sublevelId,
  skill,
});
/** Grammar done on each of the `count` days before today. */
const studied = (count: number) => Array.from({ length: count }, (_, i) => entry(i + 1));
const writing = (days: number, taskId: string, over: Partial<Attempt> = {}): Attempt => ({
  id: "a",
  at: ago(days),
  sublevelId: "A2.2",
  kind: "writing",
  taskId,
  response: "Ich kann am Dienstag leider nicht kommen, weil ich arbeiten muss.",
  feedback: null,
  ...over,
});
const progress = (over: Partial<SessionProgress> = {}): SessionProgress => ({
  day: TODAY,
  sublevelId: "A2.2",
  blockIndex: 2,
  secondsDone: 90,
  shadowLines: ["Ich warte hier."],
  ...over,
});
const lesson = (input: Partial<LessonInput> = {}) =>
  todaysLesson({ sublevel: a22, clock, dailyMinutes: 75, ledger: [], attempts: [], ...input });

const points = a22.grammar.map((point) => point.id);

describe("lessonIndex", () => {
  const index = (ledger: LedgerEntry[]) => lesson({ ledger }).plan.lessonIndex;

  it("is 1 for a new learner", () => {
    expect(index([])).toBe(1);
  });

  it("goes up once for each earlier day with a grammar lesson", () => {
    expect(index([entry(1), entry(1), entry(5)])).toBe(3);
  });

  it("stays the same all day, also after the session is finished", () => {
    const finished: LedgerEntry[] = (["srs", "grammar", "input", "speaking", "writing"] as const).map((skill) =>
      entry(0, skill),
    );
    expect(index([entry(1), ...finished])).toBe(2);
  });

  it("does not go up for a day that stopped before the grammar", () => {
    expect(index([entry(2), entry(1, "srs"), entry(1, "writing")])).toBe(2);
  });

  const short = (days: number, seconds: number) => entry(days, "grammar", "A2.2", seconds);

  it("counts a day only from the minimum of grammar time", () => {
    expect(MIN_GRAMMAR_SECONDS).toBe(180);
    expect(index([short(1, 1)])).toBe(1);
    expect(index([short(1, 179)])).toBe(1);
    expect(index([short(1, 180)])).toBe(2);
  });

  it("adds up the visits of one day", () => {
    expect(index([short(1, 60), short(1, 60), short(1, 60)])).toBe(2);
  });

  it("carries grammar time over to the next day until it reaches the minimum", () => {
    expect(index([short(3, 60), short(2, 60)])).toBe(1);
    expect(index([short(3, 60), short(2, 60), short(1, 60)])).toBe(2);
    // A quick learner repeats a point once at most.
    expect(index([short(2, 120), short(1, 120)])).toBe(2);
  });

  it("starts again from zero once a lesson is counted", () => {
    expect(index([short(2, 600), short(1, 179)])).toBe(2);
    expect(index([short(4, 100), short(3, 100), short(2, 100), short(1, 79)])).toBe(2);
  });

  it("can be reached in the shortest daily session, with and without a write block", () => {
    const written = [1, 2, 3, 4].map((n) => entry(n, "writing", "A2.1"));
    for (const ledger of [[], written]) {
      const block = lesson({ ledger, dailyMinutes: 1 }).plan.blocks.find((b) => b.kind === "grammar")!;
      expect(block.minutes * 60).toBeGreaterThanOrEqual(MIN_GRAMMAR_SECONDS);
    }
  });

  it("goes by the stored day", () => {
    // Written at 23:30 UTC yesterday, which is already today in Germany.
    const late = { ...entry(1), startedAt: "2026-01-14T23:30:00.000Z", day: TODAY };
    expect(index([late])).toBe(1);
  });

  it.each([60, -300, -240])("is the same for the same stored entries at %i minutes from UTC", (offset) => {
    // Stored in Germany: two visits either side of midnight there, on one day anywhere in America.
    const stored = [
      { ...entry(5), startedAt: "2026-01-10T22:30:00.000Z", day: "2026-01-10" },
      { ...entry(4), startedAt: "2026-01-10T23:30:00.000Z", day: "2026-01-11" },
    ];
    const there = createFixedClock(clock.now().toISOString(), offset);
    expect(lesson({ clock: there, ledger: stored }).plan.lessonIndex).toBe(3);
  });

  it("counts only this sublevel", () => {
    expect(index([entry(1, "grammar", "A2.1")])).toBe(1);
  });

  it("goes on with any session block once every grammar point is taught", () => {
    const all = points.length;
    const after = (skill: Skill) => [...studied(all).map((e, i) => ({ ...e, startedAt: ago(i + 2), day: clock.localDay(new Date(ago(i + 2))).key })), entry(1, skill)];
    expect(index(after("srs"))).toBe(all + 2);
    expect(index(after("gate"))).toBe(all + 1);
    expect(index(after("mensch"))).toBe(all + 1);
  });

  it("still teaches the last point after a day of review only", () => {
    const before = points.length - 1;
    const ledger = [...studied(before).map((e, i) => ({ ...e, startedAt: ago(i + 2), day: clock.localDay(new Date(ago(i + 2))).key })), entry(1, "srs")];
    expect(lesson({ ledger }).grammar?.id).toBe(points[before]);
  });

  it("reads the ledger in date order", () => {
    const all = points.length;
    // The srs day is the oldest, when grammar was still to be taught: it does not count.
    const ledger = [...studied(all), entry(all + 1, "srs")];
    expect(index(ledger)).toBe(all + 1);
  });
});

describe("today's lesson", () => {
  it("starts A2.2 with weil and the plan of the planner", () => {
    const today = lesson();
    expect(today.grammar?.id).toBe("g-subordinate-weil");
    expect(today.introducedIds).toEqual([]);
    expect(today.earlierGrammar).toEqual([]);
    expect(today.progress).toBeUndefined();
    expect(today.shadowLines).toEqual([]);
    expect(today.plan).toEqual(
      planSession({ sublevel: a22, lessonIndex: 1, dailyMinutes: 75, clock, history: { ledger: [], written: [] } }),
    );
  });

  it("introduces one point a lesson", () => {
    const today = lesson({ ledger: studied(2) });
    expect(today.introducedIds).toEqual(points.slice(0, 2));
    expect(today.earlierGrammar.map((p) => p.id)).toEqual(points.slice(0, 2));
    expect(today.grammar?.id).toBe(points[2]);
  });

  it("has no grammar point once all are taught", () => {
    const today = lesson({ ledger: studied(points.length) });
    expect(today.grammar).toBeUndefined();
    expect(today.earlierGrammar).toHaveLength(points.length);
  });

  it("hands the planner the whole ledger and the daily minutes", () => {
    // Four days of writing in another sublevel still use up this week's write blocks.
    const ledger = [1, 2, 3, 4].map((n) => entry(n, "writing", "A2.1"));
    const { plan } = lesson({ ledger, dailyMinutes: 45 });
    expect(plan.writeTaskId).toBeUndefined();
    expect(plan.blocks.reduce((sum, b) => sum + b.minutes, 0)).toBe(45);
  });

  it("takes 75 minutes when none are set", () => {
    const { plan } = lesson({ dailyMinutes: undefined });
    expect(plan.blocks.reduce((sum, b) => sum + b.minutes, 0)).toBe(75);
  });

  it("counts this sublevel's writing attempts as used tasks", () => {
    const task = (attempts: Attempt[]) => lesson({ ledger: studied(1), attempts }).plan.writeTaskId;
    expect(task([])).toBe("wt-a22-ueberweisung-miete");
    expect(task([writing(8, "wt-a22-ueberweisung-miete")])).toBe("wt-a22-termin-verschieben");
    expect(task([writing(8, "wt-a22-ueberweisung-miete", { kind: "retell" })])).toBe("wt-a22-ueberweisung-miete");
    expect(task([writing(8, "wt-a22-ueberweisung-miete", { sublevelId: "A2.1" })])).toBe("wt-a22-ueberweisung-miete");
  });

  it.each([
    ["nine words saved by a pause", "Ich kann am Dienstag leider nicht zum Termin kommen.", null, "wt-a22-ueberweisung-miete"],
    ["ten words", "Ich kann am Dienstag leider nicht zum Termin kommen, danke.", null, "wt-a22-termin-verschieben"],
    ["three checked words", "Ich komme nicht.", { corrections: [], moreCount: 0 }, "wt-a22-termin-verschieben"],
  ])("uses up a task, or not, with %s", (_name, response, feedback, next) => {
    const attempts = [writing(8, "wt-a22-ueberweisung-miete", { response, feedback })];
    expect(lesson({ ledger: studied(1), attempts }).plan.writeTaskId).toBe(next);
  });
});

describe("a session started today", () => {
  it("is found again with its blocks, its seconds and the lines read", () => {
    const today = lesson({ progress: progress() });
    expect(today.plan.blocks.map((b) => b.done)).toEqual([true, true, false, false, false]);
    expect(today.progress).toEqual(progress());
    expect(today.shadowLines).toEqual(["Ich warte hier."]);
  });

  it("has no lines before the text is read", () => {
    expect(lesson({ progress: progress({ shadowLines: undefined }) }).shadowLines).toEqual([]);
  });

  it.each([
    ["another sublevel", { sublevelId: "A2.1" }],
    ["another day", { day: "2026-01-14" }],
  ])("is not one of %s", (_name, over) => {
    const today = lesson({ progress: progress(over) });
    expect(today.progress).toBeUndefined();
    expect(today.shadowLines).toEqual([]);
    expect(today.plan.blocks.some((b) => b.done)).toBe(false);
  });
});

describe("the sublevel in use", () => {
  const sublevels = listSublevels();
  const inUse = async (currentSublevelId?: string) =>
    currentSublevel(sublevels, await createSettingsStore({ currentSublevelId }).get("currentSublevelId")).id;

  it("is A2.2 when nothing is stored", async () => {
    expect(DEFAULT_SUBLEVEL_ID).toBe("A2.2");
    expect(await inUse()).toBe("A2.2");
  });

  it("is the stored one", async () => {
    expect(await inUse("B1.1")).toBe("B1.1");
  });

  it("must be one the curriculum has", async () => {
    await expect(inUse("Z9")).rejects.toThrow('There is no sublevel "Z9"');
  });
});

import { describe, expect, it } from "vitest";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { ErrorEntry, ErrorTag } from "../ports/error-log";
import type { LedgerEntry } from "../ports/ledger-store";
import { createFixedClock } from "../test/fakes/clock";
import { planSession } from "./planner";
import { remedialState, type FailedSitting, type RemedialInput } from "./remedial";

const a21 = getSublevel("A2.1");
const clock = createFixedClock();
const DAY_MS = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(clock.now().getTime() - days * DAY_MS).toISOString();

/** A sitting failed 10 days ago. */
const failed = (errorTags: ErrorTag[] = [], sublevelId = "A2.1"): FailedSitting => ({
  sublevelId,
  at: ago(10),
  result: { status: "fail", errorTags, skills: [{ skill: "writing", percent: 30, met: false }] },
});

const entry = (daysAgo: number, seconds: number, skill: LedgerEntry["skill"] = "grammar"): LedgerEntry => ({
  day: clock.localDay(new Date(ago(daysAgo))).key,
  startedAt: ago(daysAgo),
  seconds,
  sublevelId: "A2.1",
  skill,
});

const mistake = (daysAgo: number, tags: ErrorTag[], more: Partial<ErrorEntry> = {}): ErrorEntry => ({
  at: ago(daysAgo),
  source: "coach",
  sublevelId: "A2.1",
  tags,
  wrong: "x",
  right: "y",
  ...more,
});

/** The hours are done, so the gate engine lets the gate open. */
const hours = entry(40, a21.hoursBudget * 3600, "srs");

const state = (input: Partial<RemedialInput> = {}) =>
  remedialState({ sublevel: a21, latest: failed(["case"]), errors: [], ledger: [hours], clock, ...input });

const pointsWith = (tag: ErrorTag) => a21.grammar.filter((p) => p.errorTags?.includes(tag)).map((p) => p.id);

describe("remedialState", () => {
  it("turns case errors into dative and accusative points", () => {
    const plan = state({ errors: [mistake(12, ["case"])] })!.plan!;
    expect(plan.tags).toEqual(["case"]);
    expect(plan.grammarPointIds).toHaveLength(5);
    expect(pointsWith("case")).toEqual(expect.arrayContaining(plan.grammarPointIds));
    expect(plan.grammarPointIds.some((id) => id.includes("dative"))).toBe(true);
  });

  it("ranks tags by the last four weeks of the log, up to the sitting", () => {
    const errors = [
      ...[11, 12, 13].map((d) => mistake(d, ["lexical"])),
      mistake(14, ["spelling"]),
      mistake(15, ["spelling"]),
      mistake(16, ["style"]),
      // Too old, and after the sitting.
      ...[39, 39, 39, 39, 2, 2, 2, 2].map((d) => mistake(d, ["punctuation"])),
    ];
    expect(state({ errors })!.plan!.tags).toEqual(["lexical", "spelling", "case"]);
  });

  it("puts a point the log names first", () => {
    const id = pointsWith("case").at(-1)!;
    expect(state({ errors: [mistake(12, ["case"], { grammarPointId: id })] })!.plan!.grammarPointIds[0]).toBe(id);
  });

  it("lists forgotten words, most often first, and write tasks that practise the points", () => {
    const [one, two] = a21.vocabulary;
    const lapse = (itemId: string) => mistake(12, [], { source: "srs", itemId });
    const plan = state({ errors: [lapse(one!.id), lapse(two!.id), lapse(two!.id), lapse("v-gone")] })!.plan!;
    expect(plan.cardItemIds).toEqual([two!.id, one!.id]);
    expect(plan.writeTaskIds.length).toBeGreaterThan(0);
    for (const taskId of plan.writeTaskIds) {
      const task = a21.writeTasks!.find((t) => t.id === taskId)!;
      expect(task.grammar.some((g) => plan.grammarPointIds.includes(g))).toBe(true);
    }
  });

  it.each(listSublevels().map((s) => [s.id, s] as const))("has five points for %s with an empty log", (id, sublevel) => {
    for (const tags of [[], ["case"]] as ErrorTag[][]) {
      const plan = remedialState({ sublevel, latest: failed(tags, id), errors: [], ledger: [], clock })!.plan!;
      expect(new Set(plan.grammarPointIds).size).toBeGreaterThan(0);
      if (!tags.length) expect(plan.grammarPointIds).toHaveLength(5);
      expect(plan.failedSkills).toEqual(["writing"]);
    }
  });

  it("opens the retake after 5 remedial sessions and not before", () => {
    const days = (n: number) => [hours, ...Array.from({ length: n }, (_, i) => entry(9 - i, 600))];
    expect(state({ ledger: days(4) })).toMatchObject({ sessionsDone: 4, retakeOpen: false, plan: { session: 5 } });
    const done = state({ ledger: days(5) })!;
    expect(done).toMatchObject({ sessionsDone: 5, retakeOpen: true });
    expect(done.plan).toBeUndefined();
    // The fifth, done today, counts from tomorrow.
    expect(state({ ledger: [...days(4), entry(0, 600)] })!.retakeOpen).toBe(false);
  });

  it("counts only grammar time of this sublevel after the day of the sitting", () => {
    const ledger = [
      hours,
      entry(11, 600),
      entry(10, 600),
      entry(9, 600, "srs"),
      { ...entry(8, 600), sublevelId: "A2.2" },
      entry(7, 100),
      entry(6, 100),
    ];
    expect(state({ ledger })!.sessionsDone).toBe(1);
  });

  it("does not open a retake without the hours", () => {
    expect(state({ ledger: [9, 8, 7, 6, 5].map((d) => entry(d, 600)) })!.retakeOpen).toBe(false);
  });

  it("starts no week without a failed sitting of this gate", () => {
    expect(state({ latest: undefined })).toBeUndefined();
    expect(state({ latest: failed([], "A2.2") })).toBeUndefined();
    for (const status of ["pass", "needs-review"] as const) {
      const latest = failed();
      expect(state({ latest: { ...latest, result: { ...latest.result, status } } })).toBeUndefined();
    }
  });
});

describe("a remedial session", () => {
  const input = { sublevel: a21, lessonIndex: 3, dailyMinutes: 75, clock, history: { ledger: [], written: [] } };
  const remedial = state()!.plan!;

  it("is named, with today's point and a task that practises the points", () => {
    const today = planSession({ ...input, remedial: { ...remedial, session: 2 } });
    expect(today.remedial).toMatchObject({ session: 2, grammarPointId: remedial.grammarPointIds[1] });
    expect(remedial.writeTaskIds).toContain(today.writeTaskId);
  });

  it("has a write block every time when writing failed", () => {
    const ledger = [1, 2, 3, 4].map((d) => entry(d, 600, "writing"));
    const history = { ledger, written: [] };
    expect(planSession({ ...input, history, remedial }).writeTaskId).toBeDefined();
    expect(planSession({ ...input, history, remedial: { ...remedial, failedSkills: [] } }).writeTaskId).toBeUndefined();
  });

  it("changes nothing for a learner without a failed gate, or for another sublevel", () => {
    const usual = planSession(input);
    expect(usual).not.toHaveProperty("remedial");
    expect(planSession({ ...input, remedial: undefined })).toStrictEqual(usual);
    expect(planSession({ ...input, remedial: { ...remedial, sublevelId: "A2.2" } })).toStrictEqual(usual);
  });
});

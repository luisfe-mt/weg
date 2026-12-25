import { describe, expect, it } from "vitest";
import { listSublevels } from "../content/curriculum";
import type { LedgerEntry } from "../ports/ledger-store";
import { createFixedClock } from "../test/fakes/clock";
import { learningPath, type GateSitting, type PathInput } from "./path";

const sublevels = listSublevels();
const pass = (sublevelId: string, at = "2026-01-10T09:00:00.000Z", totalPercent = 70): GateSitting => ({
  sublevelId,
  at,
  totalPercent,
  outcome: "pass",
});
const hours = (h: number, sublevelId = "A2.2"): LedgerEntry => ({
  startedAt: "2026-01-05T09:00:00.000Z",
  seconds: h * 3600,
  day: "2026-01-05",
  sublevelId,
  skill: "srs",
});
const path = (over: Partial<PathInput> = {}) =>
  learningPath({ sublevels, storedId: "A2.2", results: [], ledger: [], clock: createFixedClock(), ...over });
const states = (over: Partial<PathInput> = {}) => path(over).steps.map((s) => s.state);

describe("learningPath", () => {
  it("lists all eleven sublevels in order, whatever order they come in", () => {
    const { steps } = path({ sublevels: [...sublevels].reverse() });
    expect(steps.map((s) => s.sublevel.id)).toEqual(
      ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "B2.3", "C1.1", "C1.2"],
    );
  });

  it("ticks nothing without a passed gate: earlier ones are before the start, later ones ahead", () => {
    expect(states()).toEqual(["before", "before", "before", "current", ...Array(7).fill("ahead")]);
  });

  it("starts at the default sublevel when none is stored", () => {
    expect(path({ storedId: undefined }).current?.id).toBe("A2.2");
  });

  it("opens the next sublevel only after a passed gate", () => {
    const studied = [hours(100)];
    expect(path({ ledger: studied }).current?.id).toBe("A2.2");
    const after = path({ ledger: studied, results: [pass("A2.2")] });
    expect(after.current?.id).toBe("B1.1");
    expect(after.steps[3]!).toMatchObject({ state: "done", passed: { percent: 70 } });
    expect(after.steps[5]!.state).toBe("ahead");
  });

  it("does not jump over a sublevel whose gate is not passed", () => {
    const { current, steps } = path({ results: [pass("B1.1")] });
    expect(current?.id).toBe("A2.2");
    expect(steps[5]!.state).toBe("ahead");
  });

  it("goes through several passed gates", () => {
    const { current } = path({ storedId: "A1.2", results: [pass("A1.2"), pass("A2.1")] });
    expect(current?.id).toBe("A2.2");
  });

  it("keeps the first pass of a gate", () => {
    const later = pass("A2.1", "2026-02-01T09:00:00.000Z", 90);
    const first = pass("A2.1", "2026-01-01T09:00:00.000Z", 61);
    expect(path({ results: [later, first] }).steps[2]!.passed).toEqual({ at: first.at, percent: 61 });
  });

  it.each(["fail", "needs-review"] as const)("opens nothing for a sitting that ended in %s", (outcome) => {
    const { current, steps } = path({ results: [{ ...pass("A2.2"), outcome }] });
    expect(current?.id).toBe("A2.2");
    expect(steps[3]!.passed).toBeUndefined();
  });

  it("keeps a pass when a later sitting of the same gate fails", () => {
    const failed: GateSitting = { ...pass("A2.2", "2026-02-01T09:00:00.000Z", 40), outcome: "fail" };
    const { current, steps } = path({ results: [pass("A2.2"), failed] });
    expect(current?.id).toBe("B1.1");
    expect(steps[3]!).toMatchObject({ state: "done", passed: { percent: 70 } });
  });

  it("counts the hours left of the current sublevel only, in full hours done", () => {
    const next = path({ ledger: [hours(42.9), hours(30, "A2.1")] }).next;
    expect(next).toEqual({ kind: "sessions", sublevelId: "A2.2", hoursLeft: 58 });
  });

  it("names the gate as the next step from 90% of the hours", () => {
    expect(path({ ledger: [hours(89.9)] }).next.kind).toBe("sessions");
    expect(path({ ledger: [hours(90)] }).next).toEqual({ kind: "gate", sublevelId: "A2.2", hoursLeft: 10 });
    expect(path({ ledger: [hours(120)] }).next).toMatchObject({ hoursLeft: 0 });
  });

  it("is finished once the last gate is passed", () => {
    const done = path({ storedId: "C1.2", results: [pass("C1.2")] });
    expect(done.current).toBeUndefined();
    expect(done.next).toEqual({ kind: "finished" });
  });
});

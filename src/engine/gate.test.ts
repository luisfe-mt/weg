import { describe, expect, it } from "vitest";
import { listSublevels } from "../content/curriculum";
import type { GateTest, Rubric, Sublevel } from "../content/types";
import type { ExaminerOutput } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { LedgerEntry } from "../ports/ledger-store";
import { gateState, gateTasks, maySitAgain, nextTask, scoreGate, secondsLeft, type TaskAnswers } from "./gate";
import { GATE_UNLOCK_PERCENT } from "./ledger";

const clockAt = (iso: string): Clock => ({
  now: () => new Date(iso),
  localDay: (at = new Date(iso)) => ({ key: at.toISOString().slice(0, 10), utcOffsetMinutes: 0 }),
});
const clock = clockAt("2026-12-01T12:00:00.000Z");

const all = listSublevels();
const a22 = all.find((s) => s.id === "A2.2")!;

const entry = (sublevelId: string, seconds: number): LedgerEntry => ({
  startedAt: "2026-11-01T08:00:00.000Z",
  day: "2026-11-01",
  seconds,
  sublevelId,
  skill: "srs",
});

const rubricOf = (gate: GateTest, id: string): Rubric => gate.rubrics.find((r) => r.id === id)!;

const examined = (rubric: Rubric, band: number): ExaminerOutput => ({
  criteria: rubric.criteria.map((c) => ({ id: c.id, band, reason: "Meets B2." })),
  confidence: "high",
  lowConfidenceReason: "",
});

/** Every task answered: the same band on every criterion, and `share` of each key right. */
function answers(gate: GateTest, band: number, share: number): Record<string, TaskAnswers> {
  return Object.fromEntries(
    gate.tasks.map((task) => {
      if (task.skill === "speaking" || task.skill === "writing") {
        const examiner = examined(rubricOf(gate, task.rubricId), band);
        return [task.id, task.skill === "speaking" ? { examiner, transcript: "sure" as const } : { examiner }];
      }
      const right = Math.round(task.items.length * share);
      return [task.id, { keyed: Object.fromEntries(task.items.slice(0, right).map((i) => [i.id, i.answer[0]!])) }];
    }),
  );
}

/** Every speaking answer with the recogniser this sure of it, or not saying. */
function heardAs(gate: GateTest, transcript: "unsure" | "unknown" | undefined) {
  const given = answers(gate, 3, 1);
  for (const task of gate.tasks.filter((t) => t.skill === "speaking")) {
    const { examiner } = given[task.id] as { examiner: ExaminerOutput };
    given[task.id] = { examiner, transcript };
  }
  return given;
}

const firstRubricTask = (gate: GateTest) => gate.tasks.find((t) => t.skill === "speaking")!;

/** The answers with the speaking task's Examiner output replaced. */
function withSpeaking(gate: GateTest, change: (o: ExaminerOutput) => unknown) {
  const given = answers(gate, 3, 1);
  const id = firstRubricTask(gate).id;
  const output = (given[id] as { examiner: ExaminerOutput }).examiner;
  given[id] = { examiner: change(output) as ExaminerOutput, transcript: "sure" };
  return given;
}

describe.each(all.map((s) => [s.id, s] as const))("gate of %s", (_id, sublevel: Sublevel) => {
  const { gate, hoursBudget } = sublevel;
  const needed = (hoursBudget * 3600 * 90) / 100;

  it("unlocks at the same share in the content file and in the code", () => {
    expect(gate.unlockAtHoursFraction * 100).toBe(GATE_UNLOCK_PERCENT);
  });

  it("is locked just below 90% of the hours and open at exactly 90%", () => {
    const state = (seconds: number) => gateState(sublevel, [entry(sublevel.id, seconds)], clock);
    expect(state(needed - 0.001)).toMatchObject({ open: false, requiredSeconds: needed });
    expect(state(needed)).toMatchObject({ open: true });
    expect(state(needed + 1).open).toBe(true);
  });

  it("does not count hours of another sublevel, or an empty ledger", () => {
    expect(gateState(sublevel, [entry("other", needed)], clock).open).toBe(false);
    expect(gateState(sublevel, [], clock).open).toBe(false);
  });

  it("runs the tasks in spec order with the spec's time limits", () => {
    expect(gateTasks(gate).map((t) => [t.task.id, t.limitSeconds])).toEqual(
      gate.tasks.map((t) => [t.id, t.minutes * 60]),
    );
    expect(nextTask(gate, [])?.task.id).toBe(gate.tasks[0]!.id);
    expect(nextTask(gate, [gate.tasks[1]!.id])?.task.id).toBe(gate.tasks[0]!.id);
    expect(nextTask(gate, [gate.tasks[0]!.id])?.task.id).toBe(gate.tasks[1]!.id);
    expect(nextTask(gate, gate.tasks.map((t) => t.id))).toBeUndefined();
  });

  it("passes a clear pass and fails a clear fail", () => {
    const top = scoreGate(gate, answers(gate, 3, 1));
    expect(top).toMatchObject({ label: "practice score", status: "pass", totalPercent: 100, errorTags: [] });
    const bottom = scoreGate(gate, answers(gate, 0, 0));
    expect(bottom).toMatchObject({ status: "fail", totalPercent: 0 });
    expect(bottom.errorTags).toEqual(["case", "gender", "word-order", "verb-form", "lexical", ...(
      gate.rubrics.some((r) => r.criteria.some((c) => c.id === "vocabulary-spelling")) ? ["spelling"] : []
    )]);
  });

  it("fails when one skill is under its minimum although the total passes", () => {
    for (const skill of new Set(gate.tasks.map((t) => t.skill))) {
      const given = answers(gate, 3, 1);
      const none = answers(gate, 0, 0);
      for (const task of gate.tasks) if (task.skill === skill) given[task.id] = none[task.id]!;
      const result = scoreGate(gate, given);
      expect(result.totalPercent).toBeGreaterThanOrEqual(gate.passRule.minTotalPercent);
      expect(result.status).toBe("fail");
      expect(result.skills.filter((s) => !s.met).map((s) => s.skill)).toEqual([skill]);
    }
  });

  it("needs review, never passes, on low confidence or a missing or unusable score", () => {
    const [first, ...rest] = rubricOf(gate, (firstRubricTask(gate) as { rubricId: string }).rubricId).criteria;
    const firstBand = (band: unknown) => (o: ExaminerOutput) => ({
      ...o,
      criteria: [{ ...o.criteria[0]!, band }, ...o.criteria.slice(1)],
    });
    const changes: ((o: ExaminerOutput) => unknown)[] = [
      (o) => ({ ...o, confidence: "low" }),
      (o) => ({ ...o, confidence: undefined }),
      (o) => ({ ...o, criteria: o.criteria.slice(1) }),
      (o) => ({ ...o, criteria: [] }),
      (o) => ({ ...o, criteria: [...o.criteria, o.criteria[0]] }),
      (o) => ({ ...o, criteria: [...o.criteria, { id: "charm", band: 3, reason: "" }] }),
      firstBand(4),
      firstBand(-1),
      firstBand(2.5),
      firstBand(Number.NaN),
      firstBand("3"),
      firstBand(undefined),
    ];
    expect([first, ...rest].length).toBeGreaterThan(1);
    for (const change of changes) {
      const result = scoreGate(gate, withSpeaking(gate, change));
      expect(result.status).toBe("needs-review");
      expect(result.reviewReasons.length).toBeGreaterThan(0);
    }
    const unscored = answers(gate, 3, 1);
    delete unscored[firstRubricTask(gate).id];
    expect(scoreGate(gate, unscored).status).toBe("needs-review");
  });

  it("needs review when a reading or listening task has no paper, not when the paper is blank", () => {
    for (const task of gate.tasks) {
      if (task.skill !== "reading" && task.skill !== "listening") continue;
      const given = answers(gate, 3, 1);
      const missing = { status: "needs-review", reviewReasons: [{ taskId: task.id, reason: "missing-score" }] };
      delete given[task.id];
      expect(scoreGate(gate, given)).toMatchObject(missing);
      given[task.id] = { examiner: { criteria: [], confidence: "high", lowConfidenceReason: "" } };
      expect(scoreGate(gate, given)).toMatchObject(missing);
      given[task.id] = { keyed: {} };
      const blank = scoreGate(gate, given);
      expect(blank.reviewReasons).toEqual([]);
      expect(blank.tasks.find((t) => t.taskId === task.id)?.percent).toBe(0);
    }
  });

  it("states no CEFR level in its result", () => {
    for (const given of [answers(gate, 3, 1), answers(gate, 0, 0), {}]) {
      expect(JSON.stringify(scoreGate(gate, given))).not.toMatch(/\b[ABC][12]\b/i);
    }
  });
});

describe("the A2.2 pass limits", () => {
  const { gate } = a22;

  // Band 2 of 3 on speaking and writing (30 points each) and half of each key (20 points each).
  it("passes at exactly 60% in total with a skill at exactly 50%", () => {
    const result = scoreGate(gate, answers(gate, 2, 0.5));
    expect(result).toMatchObject({ status: "pass", totalPercent: 60 });
    expect(result.skills.find((s) => s.skill === "reading")).toEqual({ skill: "reading", percent: 50, met: true });
    // Two thirds is shown cut off, not rounded up.
    expect(result.skills.find((s) => s.skill === "speaking")?.percent).toBe(66.6);
  });

  it("fails one criterion band below the exact total", () => {
    const given = answers(gate, 2, 0.5);
    const speaking = given[firstRubricTask(gate).id] as { examiner: ExaminerOutput };
    speaking.examiner.criteria[1]!.band = 1;
    const result = scoreGate(gate, given);
    expect(result).toMatchObject({ status: "fail", totalPercent: 58, errorTags: [] });
  });

  it("returns the tags of the weak language criteria only", () => {
    const given = answers(gate, 0, 0);
    for (const task of gate.tasks) {
      if (task.skill !== "speaking" && task.skill !== "writing") continue;
      const output = examined(rubricOf(gate, task.rubricId), 3);
      output.criteria.find((c) => c.id.startsWith("vocabulary"))!.band = 1;
      given[task.id] = { examiner: output, transcript: "sure" };
    }
    const result = scoreGate(gate, given);
    expect(result.status).toBe("fail");
    expect(result.errorTags).toContain("lexical");
    expect(result.errorTags).not.toContain("case");
  });

  it("returns no tags until the result is a fail", () => {
    const given = answers(gate, 0, 0);
    const speaking = given[firstRubricTask(gate).id] as { examiner: ExaminerOutput };
    speaking.examiner.confidence = "low";
    expect(scoreGate(gate, given)).toMatchObject({ status: "needs-review", errorTags: [] });
  });

  it("counts a keyed answer despite spacing, capitals and a final full stop, and nothing else", () => {
    const given = answers(gate, 3, 1);
    const reading = gate.tasks.find((t) => t.skill === "reading")!;
    if (reading.skill !== "reading") throw new Error("no reading task");
    given[reading.id] = { keyed: Object.fromEntries(reading.items.map((i) => [i.id, `  ${i.answer[0]!.replace(/\.$/, "").replace(/[a-z]/g, (c) => c.toUpperCase())}. `])) };
    expect(scoreGate(gate, given).totalPercent).toBe(100);
    given[reading.id] = { keyed: Object.fromEntries(reading.items.map((i) => [i.id, `${i.answer[0]!} x`])) };
    expect(scoreGate(gate, given).totalPercent).toBe(80);
  });
});

describe("typed answers", () => {
  const points = (sublevelId: string, itemId: string, typed: string) => {
    const { gate } = all.find((s) => s.id === sublevelId)!;
    const task = gate.tasks.find((t) => "items" in t && t.items.some((i) => i.id === itemId))!;
    return scoreGate(gate, { [task.id]: { keyed: { [itemId]: typed } } }).tasks.find((t) => t.taskId === task.id)!.percent;
  };

  it("ignores the space before a percent sign and after the dot of a date", () => {
    expect(points("B2.2", "kritik-ausstattung", "35%")).toBeGreaterThan(0);
    expect(points("B2.2", "datum", "8.Oktober")).toBeGreaterThan(0);
    expect(points("B2.2", "kritik-ausstattung", "3 5%")).toBe(0);
  });
});

describe("rounding", () => {
  const { gate } = a22;
  const items = Array.from({ length: 10000 }, (_, n) => ({
    id: `i${n}`,
    question: "?",
    type: "true-false" as const,
    answer: ["ja"],
  }));
  const keyedOnly: GateTest = {
    ...gate,
    tasks: [{ id: "lesen", skill: "reading", format: "f", instructions: "i", minutes: 1, points: 100, material: { text: "t" }, items }],
  };
  const right = (n: number) => ({ lesen: { keyed: Object.fromEntries(items.slice(0, n).map((i) => [i.id, "ja"])) } });

  it("does not round 59.99% up to the 60% limit", () => {
    expect(scoreGate(keyedOnly, right(5999))).toMatchObject({ status: "fail", totalPercent: 59.9 });
    expect(scoreGate(keyedOnly, right(6000))).toMatchObject({ status: "pass", totalPercent: 60 });
  });

  it("never passes a gate without tasks", () => {
    expect(scoreGate({ ...gate, tasks: [] }, {}).status).toBe("needs-review");
  });
});

describe("secondsLeft", () => {
  const task = { minutes: 2 };
  const start = "2026-12-01T12:00:00.000Z";

  it("counts down from the task's limit and stops at zero", () => {
    expect(secondsLeft(task, start, clockAt(start))).toBe(120);
    expect(secondsLeft(task, start, clockAt("2026-12-01T12:01:59.500Z"))).toBe(1);
    expect(secondsLeft(task, start, clockAt("2026-12-01T12:02:00.000Z"))).toBe(0);
    expect(secondsLeft(task, start, clockAt("2026-12-01T13:00:00.000Z"))).toBe(0);
  });

  // Was "120 again": that let a learner wind the clock back for a fresh limit.
  it("ends a task whose clock was set back, and one with an unreadable start", () => {
    expect(secondsLeft(task, start, clockAt("2026-12-01T11:00:00.000Z"))).toBe(0);
    expect(secondsLeft(task, start, clockAt("2026-12-01T11:59:58.000Z"))).toBe(120);
    const seen = "2026-12-01T12:01:00.000Z";
    expect(secondsLeft(task, start, clockAt("2026-12-01T12:00:30.000Z"), seen)).toBe(0);
    expect(secondsLeft(task, start, clockAt(seen), seen)).toBe(60);
    expect(secondsLeft(task, "nonsense", clockAt(start))).toBe(0);
  });
});

describe("a spoken answer and its transcript", () => {
  const { gate } = a22;

  it("passes when the recogniser was sure", () => {
    expect(scoreGate(gate, answers(gate, 3, 1)).status).toBe("pass");
  });

  it.each(["unsure", "unknown", undefined] as const)("needs review when it is %s", (transcript) => {
    const result = scoreGate(gate, heardAs(gate, transcript));
    expect(result.status).toBe("needs-review");
    expect(result.reviewReasons).toEqual(
      gate.tasks.filter((t) => t.skill === "speaking").map((t) => ({ taskId: t.id, reason: "low-confidence" })),
    );
  });
});

describe("maySitAgain", () => {
  const [speaking, writing, listening] = a22.gate.tasks;
  const done = { handedInAt: "2026-12-01T12:00:00.000Z" };
  const may = (id: string, run: object) => maySitAgain(a22.gate, { [id]: run });

  it("allows a new sitting only when a technical failure left a handed-in task with nothing", () => {
    expect(may(speaking!.id, { ...done, technicalFailure: true })).toBe(true);
    expect(may(listening!.id, { ...done, technicalFailure: true, plays: 0 })).toBe(true);
    expect(may(speaking!.id, done)).toBe(false);
    expect(may(speaking!.id, { technicalFailure: true })).toBe(false);
    expect(may(speaking!.id, { ...done, technicalFailure: true, recordings: [{}] })).toBe(false);
    expect(may(listening!.id, { ...done, technicalFailure: true, plays: 1 })).toBe(false);
    expect(may(writing!.id, { ...done, technicalFailure: true })).toBe(false);
  });
});

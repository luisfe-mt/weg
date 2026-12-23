import { describe, expect, it } from "vitest";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Sublevel } from "../content/types";
import type { LedgerEntry, Skill } from "../ports/ledger-store";
import type { BlockKind, SessionPlan } from "../ports/session";
import { createFixedClock } from "../test/fakes/clock";
import { grammarForLesson } from "./drills";
import { grammarIntroducedBy, planSession, type PlanInput } from "./planner";

const a22 = getSublevel("A2.2");
const DAY_MS = 24 * 60 * 60 * 1000;
// 10:00 on 15 January 2026 in Germany.
const clock = createFixedClock();

const entry = (startedAt: string, skill: Skill = "writing", sublevelId = "A2.2"): LedgerEntry => ({
  startedAt,
  skill,
  sublevelId,
  seconds: 600,
});

/** A write `n` days before the fixed clock's today, at the same time of day. */
const wroteDaysAgo = (n: number, skill?: Skill, sublevelId?: string) =>
  entry(new Date(clock.now().getTime() - n * DAY_MS).toISOString(), skill, sublevelId);

const plan = (input: Partial<PlanInput> = {}) =>
  planSession({ sublevel: a22, lessonIndex: 1, dailyMinutes: 75, clock, history: { ledger: [] }, ...input });

/**
 * The ledger of a learner now at `lessonIndex`, one lesson a day, who wrote on the lessons given.
 * All of it is more than a week back, so it does not count against today's write block.
 */
function studied(lessonIndex: number, wrote: number[]) {
  return {
    ledger: Array.from({ length: lessonIndex - 1 }, (_, i) =>
      wroteDaysAgo(lessonIndex - i + 6, wrote.includes(i + 1) ? "writing" : "srs"),
    ),
  };
}

/** A learner doing lesson after lesson, `gaps` days apart in turn, logging the time as they go. */
function simulate(lessons: number, gaps: number[]) {
  const moving = createFixedClock();
  const ledger: LedgerEntry[] = [];
  return Array.from({ length: lessons }, (_, i) => {
    const lesson = i + 1;
    const task = plan({ clock: moving, lessonIndex: lesson, history: { ledger } }).writeTaskId;
    ledger.push(entry(moving.now().toISOString(), "srs"));
    if (task) ledger.push(entry(moving.now().toISOString()));
    moving.advance(gaps[i % gaps.length]! * DAY_MS);
    return { lesson, task };
  });
}

const kinds = (p: SessionPlan) => p.blocks.map((b) => b.kind);
const minutes = (p: SessionPlan) => Object.fromEntries(p.blocks.map((b) => [b.kind, b.minutes]));
const total = (p: SessionPlan) => p.blocks.reduce((sum, b) => sum + b.minutes, 0);
const done = (p: SessionPlan) => p.blocks.map((b) => b.done);

const ALL: BlockKind[] = ["srs", "grammar", "input", "speak", "write"];
const NO_WRITE: BlockKind[] = ["srs", "grammar", "input", "speak"];
const fourWrites = { ledger: [1, 2, 3, 4].map((n) => wroteDaysAgo(n)) };
/** The north star's ranges at 75 minutes (section 6). */
const RANGES = { srs: [15, 20], grammar: [10, 15], input: [25, 30], speak: [10, 15], write: [10, 10] } as const;

describe("A2.2 lesson 1", () => {
  it("is this plan", () => {
    expect(plan()).toEqual({
      day: "2026-01-15",
      sublevelId: "A2.2",
      lessonIndex: 1,
      themeId: "auslaenderbehoerde",
      writeTaskId: "wt-a22-termin-verschieben",
      blocks: [
        { kind: "srs", minutes: 17, done: false },
        { kind: "grammar", minutes: 12, done: false },
        { kind: "input", minutes: 25, done: false },
        { kind: "speak", minutes: 11, done: false },
        { kind: "write", minutes: 10, done: false },
      ],
    });
  });

  it("teaches weil, which its write task needs", () => {
    expect(grammarForLesson(a22, grammarIntroducedBy(a22, 0))?.id).toBe("g-subordinate-weil");
    expect(a22.writeTasks?.find((t) => t.id === plan().writeTaskId)?.grammar).toEqual(["g-subordinate-weil"]);
  });

  it("is the same plan every time it is built", () => {
    expect(plan()).toEqual(plan());
  });
});

describe("minutes", () => {
  it("sit in the north-star ranges at 75", () => {
    for (const history of [{ ledger: [] }, fourWrites]) {
      for (const block of plan({ history }).blocks) {
        expect(block.minutes).toBeGreaterThanOrEqual(RANGES[block.kind][0]);
        expect(block.minutes).toBeLessThanOrEqual(RANGES[block.kind][1]);
      }
    }
  });

  it("give the write block's time to the others on a day without one", () => {
    expect(minutes(plan({ history: fourWrites }))).toEqual({ srs: 19, grammar: 14, input: 29, speak: 13 });
  });

  it("scale from 45 to 120 and add up to the daily minutes", () => {
    expect(minutes(plan({ dailyMinutes: 45 }))).toEqual({ srs: 10, grammar: 7, input: 15, speak: 7, write: 6 });
    expect(minutes(plan({ dailyMinutes: 120 }))).toEqual({ srs: 27, grammar: 19, input: 40, speak: 18, write: 16 });
    const share: Record<BlockKind, number> = { srs: 17, grammar: 12, input: 25, speak: 11, write: 10 };
    for (let daily = 45; daily <= 120; daily++) {
      for (const history of [{ ledger: [] }, fourWrites]) {
        const p = plan({ dailyMinutes: daily, history });
        const shares = p.blocks.reduce((sum, b) => sum + share[b.kind], 0);
        expect(total(p)).toBe(daily);
        for (const b of p.blocks) expect(Math.abs(b.minutes - (daily * share[b.kind]) / shares)).toBeLessThan(1);
      }
    }
  });

  it("are whole numbers when the setting is not one", () => {
    const p = plan({ dailyMinutes: 60.6 });
    expect(total(p)).toBe(61);
    expect(p.blocks.every((b) => Number.isInteger(b.minutes))).toBe(true);
  });

  it("stay within 45 and 120 whatever the setting says, and 75 when it says nothing usable", () => {
    expect(total(plan({ dailyMinutes: 10 }))).toBe(45);
    expect(total(plan({ dailyMinutes: 600 }))).toBe(120);
    expect(total(plan({ dailyMinutes: Number.NaN }))).toBe(75);
  });
});

describe("write days", () => {
  it("has a write block after three writes and none after four", () => {
    const three = { ledger: [1, 2, 3].map((n) => wroteDaysAgo(n)) };
    expect(kinds(plan({ history: three }))).toEqual(ALL);
    const without = plan({ history: fourWrites });
    expect(kinds(without)).toEqual(NO_WRITE);
    expect(without).not.toHaveProperty("writeTaskId");
  });

  it("counts a week: six days back counts, seven does not", () => {
    const writes = (oldest: number) => ({ ledger: [1, 2, 3, oldest].map((n) => wroteDaysAgo(n)) });
    expect(kinds(plan({ history: writes(6) }))).toEqual(NO_WRITE);
    expect(kinds(plan({ history: writes(7) }))).toEqual(ALL);
  });

  it("keeps the write block after today's write, so a reopened session has the same plan", () => {
    const history = { ledger: [0, 1, 2, 3].map((n) => wroteDaysAgo(n)) };
    expect(kinds(plan({ history }))).toEqual(ALL);
  });

  it("counts days, not ledger entries", () => {
    const history = { ledger: [1, 1, 1, 1].map((n) => wroteDaysAgo(n)) };
    expect(kinds(plan({ history }))).toEqual(ALL);
  });

  it("counts only writing, from every sublevel", () => {
    const other = { ledger: [1, 2, 3, 4].map((n) => wroteDaysAgo(n, "speaking")) };
    expect(kinds(plan({ history: other }))).toEqual(ALL);
    const earlier = { ledger: [1, 2, 3, 4].map((n) => wroteDaysAgo(n, "writing", "A2.1")) };
    expect(kinds(plan({ history: earlier }))).toEqual(NO_WRITE);
  });

  it("goes by the local day of an entry, not the UTC date", () => {
    // 23:30 UTC on the 8th is already the 9th in Germany, the first day inside the week.
    const history = { ledger: [wroteDaysAgo(1), wroteDaysAgo(2), wroteDaysAgo(3), entry("2026-01-08T23:30:00.000Z")] };
    expect(kinds(plan({ history }))).toEqual(NO_WRITE);
  });

  it("stays at 3 to 5 writes in any week of a 14-day run", () => {
    const moving = createFixedClock();
    const ledger: LedgerEntry[] = [];
    const wrote: boolean[] = [];
    for (let day = 0; day < 14; day++) {
      const today = plan({ clock: moving, lessonIndex: day + 1, history: { ledger } });
      wrote.push(today.writeTaskId !== undefined);
      if (today.writeTaskId) ledger.push(entry(moving.now().toISOString()));
      moving.advance(DAY_MS);
    }
    for (let start = 0; start + 7 <= wrote.length; start++) {
      const count = wrote.slice(start, start + 7).filter(Boolean).length;
      expect(count).toBeGreaterThanOrEqual(3);
      expect(count).toBeLessThanOrEqual(5);
    }
  });
});

describe("lessonIndex", () => {
  it("must be a whole number from 1", () => {
    for (const lessonIndex of [0, -1, 1.5, Number.NaN]) {
      expect(() => plan({ lessonIndex })).toThrow("lessonIndex must be a whole number from 1");
    }
  });
});

describe("themes", () => {
  it("rotate in sublevel order and start again", () => {
    const ids = a22.themes.map((t) => t.id);
    const seen = Array.from({ length: ids.length + 1 }, (_, i) => plan({ lessonIndex: i + 1 }).themeId);
    expect(seen).toEqual([...ids, ids[0]]);
  });
});

describe("write tasks", () => {
  const taskFor = (lessonIndex: number, sublevel = a22) => plan({ lessonIndex, sublevel }).writeTaskId;

  it("only ask for grammar taught by today, on every lesson", () => {
    for (let lesson = 1; lesson <= 40; lesson++) {
      const taught = grammarIntroducedBy(a22, lesson);
      const task = a22.writeTasks?.find((t) => t.id === taskFor(lesson));
      expect(task, `lesson ${lesson}`).toBeDefined();
      expect(taught).toEqual(expect.arrayContaining(task!.grammar));
    }
  });

  it("allow the point taught today", () => {
    // Lesson 2 teaches dass, which the bank task needs.
    expect(taskFor(2)).toBe("wt-a22-ueberweisung-miete");
  });

  it("come from another theme when today's has none unused", () => {
    // Lesson 4 is vertraege-versicherung; its only task needs the comparative. Lessons 1 to 3
    // used three tasks, so the one that became ready today is next.
    const fourth = plan({ lessonIndex: 4, history: studied(4, [1, 2, 3]) });
    expect(fourth.themeId).toBe("vertraege-versicherung");
    expect(fourth.writeTaskId).toBe("wt-a22-zimmer-anzeige");
  });

  it("count only the writing of this sublevel, before today", () => {
    const at = (history: PlanInput["history"]) => plan({ lessonIndex: 4, history }).writeTaskId;
    // Writing done today must not change today's task.
    expect(at({ ledger: [...studied(4, [1, 2, 3]).ledger, wroteDaysAgo(0)] })).toBe("wt-a22-zimmer-anzeige");
    // Study days of another sublevel are not lessons of this one.
    const other = [10, 9, 8].map((n) => wroteDaysAgo(n, "writing", "A2.1"));
    expect(at({ ledger: other })).toBe("wt-a22-paket-nachbarin");
  });

  // One task for each of the first six themes, all ready from the start. Writing on lessons 1 to 6
  // uses them in order; lessons 9 and later come round to the themes again.
  const six = {
    ...a22,
    writeTasks: a22.themes.slice(0, 6).map((theme, i) => ({ ...a22.writeTasks![0]!, id: `wt-${i}`, theme: theme.id })),
  };
  const sixAt = (lessonIndex: number, wrote = [1, 2, 3, 4, 5, 6]) =>
    plan({ sublevel: six, lessonIndex, history: studied(lessonIndex, wrote) }).writeTaskId;

  it("repeat today's theme when it was not among the last four written", () => {
    expect(sixAt(10)).toBe("wt-1");
  });

  it("repeat the least recently used task when today's theme was used recently", () => {
    expect(sixAt(11)).toBe("wt-0");
  });

  it("take an unused task before repeating today's theme", () => {
    expect(sixAt(9, [1, 2, 3, 4, 5])).toBe("wt-5");
  });

  describe.each([
    { use: "daily use", gaps: [1] },
    { use: "three days a week", gaps: [2, 2, 3] },
  ])("over 40 lessons of $use", ({ gaps }) => {
    const written = simulate(40, gaps).filter((session) => session.task);

    it("never give the same task in two writing sessions in a row", () => {
      expect(written.length).toBeGreaterThan(20);
      for (let i = 1; i < written.length; i++) {
        expect(written[i]!.task, `lesson ${written[i]!.lesson}`).not.toBe(written[i - 1]!.task);
      }
    });

    it("use every ready task before repeating one, and every task in the end", () => {
      const used = new Set<string>();
      for (const { lesson, task } of written) {
        const taught = grammarIntroducedBy(a22, lesson);
        const ready = a22.writeTasks!.filter((w) => w.grammar.every((id) => taught.includes(id)));
        expect(ready.map((w) => w.id), `lesson ${lesson}`).toContain(task);
        if (used.has(task!)) expect(ready.filter((w) => !used.has(w.id)), `lesson ${lesson}`).toEqual([]);
        used.add(task!);
      }
      expect(used.size).toBe(a22.writeTasks!.length);
    });
  });

  it("are picked quickly at lesson 200", () => {
    const history = studied(200, Array.from({ length: 199 }, (_, i) => i + 1));
    expect(plan({ lessonIndex: 200, history }).writeTaskId).toBeDefined();
  }, 1000); // the time limit is the check

  it("treat grammar of an earlier sublevel as known", () => {
    const task = { ...a22.writeTasks![0]!, grammar: ["g-from-a21"] };
    expect(taskFor(1, { ...a22, writeTasks: [task] })).toBe(task.id);
  });

  it("leave the write block out when no task is ready", () => {
    const task = { ...a22.writeTasks![0]!, grammar: ["g-comparative"] };
    expect(kinds(plan({ sublevel: { ...a22, writeTasks: [task] } }))).toEqual(NO_WRITE);
  });
});

describe("a sublevel without write tasks", () => {
  it("has four blocks that fill the daily minutes", () => {
    const without = listSublevels().filter((s: Sublevel) => !s.writeTasks?.length);
    expect(without.length).toBeGreaterThan(0);
    for (const sublevel of without) {
      const p = plan({ sublevel });
      expect(kinds(p)).toEqual(NO_WRITE);
      expect(p).not.toHaveProperty("writeTaskId");
      expect(p.themeId).toBe(sublevel.themes[0]!.id);
      expect(total(p)).toBe(75);
    }
  });
});

describe("after the last grammar point", () => {
  it("still plans all five blocks", () => {
    const last = a22.grammar.length;
    expect(grammarForLesson(a22, grammarIntroducedBy(a22, last))).toBeUndefined();
    expect(grammarIntroducedBy(a22, last + 20)).toEqual(grammarIntroducedBy(a22, last));
    expect(kinds(plan({ lessonIndex: last + 20 }))).toEqual(ALL);
  });
});

describe("resume", () => {
  const progress = (blockIndex: number, day = "2026-01-15") => ({
    ledger: [],
    progress: { day, blockIndex, secondsDone: 120 },
  });

  it("marks the blocks before the saved one as done", () => {
    expect(done(plan({ history: progress(2) }))).toEqual([true, true, false, false, false]);
    expect(done(plan({ history: progress(5) }))).toEqual([true, true, true, true, true]);
  });

  it("starts a new plan on a new local day", () => {
    const moving = createFixedClock("2026-01-15T22:30:00.000Z"); // 23:30 in Germany
    const history = progress(3);
    expect(done(plan({ clock: moving, history }))).toEqual([true, true, true, false, false]);
    moving.advance(60 * 60 * 1000); // 00:30, still the 15th in UTC
    const next = plan({ clock: moving, history });
    expect(next.day).toBe("2026-01-16");
    expect(done(next)).toEqual([false, false, false, false, false]);
  });
});

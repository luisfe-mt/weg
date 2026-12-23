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

  it("come from the next theme with a ready task when today's theme has none", () => {
    // Lesson 4 is vertraege-versicherung; its only task needs the comparative.
    expect(plan({ lessonIndex: 4 }).themeId).toBe("vertraege-versicherung");
    expect(taskFor(4)).toBe("wt-a22-paket-nachbarin");
  });

  it("move on to the theme's next task when the theme comes round again", () => {
    // bank-geld is lesson 2, 10 and 18; the superlative task is ready from lesson 10.
    expect(taskFor(2)).toBe("wt-a22-ueberweisung-miete");
    expect(taskFor(10)).toBe("wt-a22-drei-banken");
    expect(taskFor(18)).toBe("wt-a22-ueberweisung-miete");
  });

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

import { describe, expect, it } from "vitest";
import { listSublevels } from "../content/curriculum";
import type { LedgerEntry, Skill } from "../ports/ledger-store";
import { createFixedClock } from "../test/fakes/clock";
import { conversationEntry, weeklySlot } from "./mensch";

// Thursday 15 Jan 2026, 10:00 local. Its week is Monday the 12th to Sunday the 18th.
const clock = createFixedClock();
const sublevel = (id: string) => listSublevels().find((s) => s.id === id)!;
const entry = (day: string, skill: Skill = "mensch", sublevelId = "A2.1"): LedgerEntry => ({
  day,
  startedAt: `${day}T09:00:00.000Z`,
  seconds: 1800,
  sublevelId,
  skill,
});
const slot = (ledger: LedgerEntry[], id = "A2.1") => weeklySlot(sublevel(id), ledger, clock);

describe("weeklySlot", () => {
  it.each(["A1.1", "A1.2"])("has no slot in %s", (id) => {
    expect(slot([], id)).toBeUndefined();
  });

  it.each(listSublevels().filter((s) => s.order >= 3).map((s) => s.id))("has an open slot in %s", (id) => {
    expect(slot([], id)).toMatchObject({ done: false });
  });

  it.each([
    ["Monday", "2026-01-12", true],
    ["Sunday", "2026-01-18", true],
    ["the Sunday before", "2026-01-11", false],
    ["the Monday after", "2026-01-19", false],
  ])("takes a conversation on %s (%s) for this week: %s", (_, day, done) => {
    expect(slot([entry(day)])?.done).toBe(done);
  });

  it("counts a conversation of any sublevel for the week, and no other time", () => {
    expect(slot([entry("2026-01-13", "mensch", "A2.2")])?.done).toBe(true);
    expect(slot([entry("2026-01-13", "speaking")])?.done).toBe(false);
  });

  it("gives the next card only after a conversation, not after a week without one", () => {
    const [first, second] = sublevel("A2.1").talkScenarios;
    expect(slot([])?.scenario).toBe(first);
    expect(slot([entry("2025-10-01")])?.scenario).toBe(second);
    // This week's conversation keeps its card until the week is over.
    expect(slot([entry("2026-01-13")])?.scenario).toBe(first);
    // Other sublevels' conversations do not move this one on.
    expect(slot([entry("2025-10-01", "mensch", "A2.2")])?.scenario).toBe(first);
  });

  it("starts again after the last card and never takes one the gate tests", () => {
    for (const { id, talkScenarios, gate } of listSublevels().filter((s) => s.order >= 3)) {
      const inGate: (string | undefined)[] = gate.tasks.map((task) => ("talkScenario" in task ? task.talkScenario : undefined));
      const earlier: LedgerEntry[] = [];
      const seen = talkScenarios.map(() => {
        const next = slot(earlier, id)!.scenario.id;
        earlier.push(entry("2025-10-01", "mensch", id));
        return next;
      });
      expect(seen.filter((s) => inGate.includes(s)), id).toEqual([]);
      expect(new Set(seen).size, id).toBe(talkScenarios.filter((s) => !inGate.includes(s.id)).length);
    }
  });
});

describe("conversationEntry", () => {
  it("adds 30 minutes under mensch, now", () => {
    expect(conversationEntry("A2.1", [entry("2026-01-11")], clock)).toEqual({
      startedAt: "2026-01-15T09:00:00.000Z",
      seconds: 1800,
      sublevelId: "A2.1",
      skill: "mensch",
    });
  });

  it("adds nothing a second time in one week", () => {
    expect(conversationEntry("A2.1", [entry("2026-01-12")], clock)).toBeUndefined();
  });
});

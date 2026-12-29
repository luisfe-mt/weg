import { describe, expect, expectTypeOf, it } from "vitest";
import type { Clock } from "../ports/clock";
import type { LedgerEntry, LedgerStore, Skill } from "../ports/ledger-store";
import { createFixedClock } from "../test/fakes/clock";
import * as ledger from "./ledger";

const { GATE_UNLOCK_PERCENT, gateUnlocked, hoursLabel, summarise } = ledger;
type BlockTime = ledger.BlockTime;

const HOUR = 3600;
const clock = createFixedClock(); // one hour ahead of UTC all year

/** The shared fake has one offset; this one changes clocks as Germany did in 2026. */
const berlin: Clock = {
  now: () => new Date("2026-12-01T12:00:00.000Z"),
  localDay: (at = berlin.now()) => {
    const summer = at >= new Date("2026-03-29T01:00:00Z") && at < new Date("2026-10-25T01:00:00Z");
    const utcOffsetMinutes = summer ? 120 : 60;
    return { key: new Date(at.getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10), utcOffsetMinutes };
  },
};

const entry = (startedAt: string, seconds: number, skill: Skill = "srs", sublevelId = "a2.2"): LedgerEntry => ({
  // The day the adapter would have stored; an unreadable start time still needs one.
  day: berlin.localDay(new Date(Date.parse(startedAt) || 0)).key,
  startedAt,
  seconds,
  skill,
  sublevelId,
});

/** Day key and srs seconds, which is all the splitting tests need. */
const srsByDay = (entries: LedgerEntry[], at: Clock) =>
  summarise(entries, at, "a2.2").days.map((d) => [d.day, d.seconds.srs]);

describe("summarise", () => {
  it("adds up seconds per skill per local day, oldest day first", () => {
    const summary = summarise(
      [
        entry("2026-01-16T09:00:00.000Z", 50, "mensch"),
        entry("2026-01-15T09:00:00.000Z", 600, "srs"),
        entry("2026-01-15T10:00:00.000Z", 300, "srs"),
        entry("2026-01-15T11:00:00.000Z", 120, "grammar"),
      ],
      clock,
      "a2.2",
    );
    const none = { srs: 0, grammar: 0, input: 0, speaking: 0, writing: 0, gate: 0, mensch: 0 };
    expect(summary).toEqual({
      days: [
        { day: "2026-01-15", seconds: { ...none, srs: 900, grammar: 120 } },
        { day: "2026-01-16", seconds: { ...none, mensch: 50 } },
      ],
      totalSeconds: 1070,
    });
  });

  it("counts only the sublevel asked for", () => {
    const entries = [entry("2026-01-15T09:00:00.000Z", 60), entry("2026-01-15T09:00:00.000Z", 999, "srs", "a2.1")];
    expect(summarise(entries, clock, "a2.2").totalSeconds).toBe(60);
  });

  it("splits an entry that crosses local midnight, not UTC midnight", () => {
    // 23:30 to 00:40 where the learner is.
    expect(srsByDay([entry("2026-01-15T22:30:00.000Z", 4200)], clock)).toEqual([
      ["2026-01-15", 1800],
      ["2026-01-16", 2400],
    ]);
  });

  it("keeps an entry that ends exactly at midnight on one day", () => {
    expect(srsByDay([entry("2026-01-15T22:00:00.000Z", HOUR)], clock)).toEqual([["2026-01-15", HOUR]]);
  });

  it("splits an entry longer than a day over every day it touches", () => {
    // From noon, for 50 hours.
    expect(srsByDay([entry("2026-01-15T11:00:00.000Z", 50 * HOUR)], clock)).toEqual([
      ["2026-01-15", 12 * HOUR],
      ["2026-01-16", 24 * HOUR],
      ["2026-01-17", 14 * HOUR],
    ]);
  });

  it("gives the spring daylight-saving day 23 hours", () => {
    // From local midnight on 29 March.
    expect(srsByDay([entry("2026-03-28T23:00:00.000Z", 24 * HOUR)], berlin)).toEqual([
      ["2026-03-29", 23 * HOUR],
      ["2026-03-30", HOUR],
    ]);
  });

  it("gives the autumn daylight-saving day 25 hours", () => {
    // From local midnight on 25 October.
    expect(srsByDay([entry("2026-10-24T22:00:00.000Z", 26 * HOUR)], berlin)).toEqual([
      ["2026-10-25", 25 * HOUR],
      ["2026-10-26", HOUR],
    ]);
  });

  it("does not let floating-point error keep an exact 90% locked", () => {
    // Added up as plain numbers, 32400 times 0.1 gives 3239.999999998, just under 90% of an hour.
    const entries = Array.from({ length: 32_400 }, () => entry("2026-01-15T09:00:00.000Z", 0.1));
    const { totalSeconds } = summarise(entries, clock, "a2.2");
    expect(totalSeconds).toBe(3240);
    expect(gateUnlocked(totalSeconds, 1)).toBe(true);
  }, 30_000); // 32 400 entries can take seconds on a busy machine

  it("counts in whole milliseconds", () => {
    expect(summarise([entry("2026-01-15T09:00:00.000Z", 0.0999996)], clock, "a2.2").totalSeconds).toBe(0.1);
  });

  it.each([
    ["negative", "2026-01-15T09:00:00.000Z", -60],
    ["not a number", "2026-01-15T09:00:00.000Z", Number.NaN],
    ["endless", "2026-01-15T09:00:00.000Z", Number.POSITIVE_INFINITY],
    ["without a start time", "yesterday", 60],
  ])("counts nothing for an entry that is %s", (_name, startedAt, seconds) => {
    const entries = [entry("2026-01-15T09:00:00.000Z", 100), entry(startedAt, seconds)];
    expect(summarise(entries, clock, "a2.2").totalSeconds).toBe(100);
  });
});

describe("summarise after a time zone change", () => {
  // Stored in Germany as the 16th; in UTC-5 the start time would fall on the 15th.
  const stored = { ...entry("2026-01-15T23:30:00.000Z", 600), day: "2026-01-16" };

  it.each([60, -300, -240])("keeps the stored day at %i minutes from UTC", (offset) => {
    const there = createFixedClock("2026-01-20T09:00:00.000Z", offset);
    expect(srsByDay([stored], there)).toEqual([["2026-01-16", 600]]);
  });

  it("puts the time after a midnight on the days after the stored one", () => {
    const long = { ...entry("2026-01-31T22:30:00.000Z", 25.5 * HOUR), day: "2026-01-31" };
    expect(srsByDay([long], clock)).toEqual([
      ["2026-01-31", 0.5 * HOUR],
      ["2026-02-01", 24 * HOUR],
      ["2026-02-02", HOUR],
    ]);
  });
});

describe("hoursLabel", () => {
  it("shows whole hours, rounded down", () => {
    expect(hoursLabel(0, 100)).toBe("0 of 100 hours");
    expect(hoursLabel(42 * HOUR, 100)).toBe("42 of 100 hours");
    expect(hoursLabel(43 * HOUR - 1, 100)).toBe("42 of 100 hours");
  });
});

describe("gateUnlocked", () => {
  it("unlocks at 90% of the budget", () => {
    expect(GATE_UNLOCK_PERCENT).toBe(90);
  });

  it.each([
    ["89.99%", 89.99 * HOUR, false],
    ["90%", 90 * HOUR, true],
    ["100%", 100 * HOUR, true],
  ])("at %s of a 100 hour budget is %s seconds: %s", (_share, seconds, unlocked) => {
    expect(gateUnlocked(seconds, 100)).toBe(unlocked);
  });

  it("is exact for every whole-hour budget", () => {
    for (let budget = 1; budget <= 1000; budget++) {
      const ninety = budget * 3240;
      expect(gateUnlocked(ninety, budget), `${budget} hours`).toBe(true);
      expect(gateUnlocked(ninety - 0.001, budget), `${budget} hours`).toBe(false);
    }
  });

  it("stays locked when there is no budget", () => {
    expect(gateUnlocked(0, 0)).toBe(false);
    expect(gateUnlocked(HOUR, -1)).toBe(false);
  });
});

describe("append-only", () => {
  it("offers no way to change or remove an entry", () => {
    // The type line is checked by `npm run typecheck`.
    expectTypeOf<keyof LedgerStore>().toEqualTypeOf<"append" | "list">();
    expect(Object.keys(ledger).sort()).toEqual(["GATE_UNLOCK_PERCENT", "blockEntry", "gateUnlocked", "hoursLabel", "summarise"]);
  });
});

describe("blockEntry", () => {
  const at = (minute: number, second = 0) =>
    `2026-01-15T09:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;
  const block = (over: Partial<BlockTime> = {}): BlockTime => ({
    kind: "srs",
    sublevelId: "A2.2",
    stretches: [{ from: at(0), to: at(5) }],
    needsConnection: false,
    attempts: [],
    plannedMinutes: 10,
    ledger: [],
    ...over,
  });
  // 09:00 UTC is 10:00 in Germany.
  const clock = createFixedClock();
  const blockEntry = (b: BlockTime) => ledger.blockEntry(b, clock);
  const booked = (seconds: number, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
    day: "2026-01-15",
    startedAt: at(0),
    seconds,
    sublevelId: "A2.2",
    skill: "srs",
    ...over,
  });
  const hoursAsleep = (hours: number) => [{ from: at(0), to: new Date(Date.parse(at(0)) + hours * 3_600_000).toISOString() }];
  const written = (time: string, kind: "writing" | "retell" = "writing", sublevelId = "A2.2") => ({
    at: time,
    kind,
    sublevelId,
  });

  it("counts the stretches spent, without the pauses between them", () => {
    const stretches = [
      { from: at(0), to: at(5) },
      { from: at(20), to: at(21, 30) },
    ];
    expect(blockEntry(block({ stretches }))).toEqual({
      startedAt: at(0),
      seconds: 390,
      sublevelId: "A2.2",
      skill: "srs",
    });
  });

  it.each([
    ["srs", "srs"],
    ["grammar", "grammar"],
    ["input", "input"],
    ["speak", "speaking"],
  ] as const)("books the %s block as %s", (kind, skill) => {
    expect(blockEntry(block({ kind }))?.skill).toBe(skill);
  });

  it("counts nothing when no time passed, also with a clock that went back", () => {
    expect(blockEntry(block({ stretches: [] }))).toBeUndefined();
    expect(blockEntry(block({ stretches: [{ from: at(5), to: at(0) }] }))).toBeUndefined();
    const mixed = [
      { from: at(5), to: at(0) },
      { from: at(10), to: at(11) },
    ];
    expect(blockEntry(block({ stretches: mixed }))?.seconds).toBe(60);
  });

  it("dates the visit by its first real stretch, not by a moment on a wrong clock", () => {
    // The computer's date was corrected just after the block opened.
    const wrong = { from: "2026-03-01T08:00:00.000Z", to: "2026-03-01T08:00:00.020Z" };
    const stretches = [wrong, { from: at(0), to: at(5) }];
    expect(blockEntry(block({ stretches }))).toMatchObject({ startedAt: at(0), seconds: 300 });
    expect(blockEntry(block({ stretches, ledger: [booked(1100)] }))?.seconds).toBe(100);
  });

  it("counts whole seconds", () => {
    const stretches = [{ from: "2026-01-15T09:00:00.000Z", to: "2026-01-15T09:00:01.600Z" }];
    expect(blockEntry(block({ stretches }))?.seconds).toBe(2);
  });

  it("counts nothing for a block that only said it needs a connection", () => {
    expect(blockEntry(block({ kind: "input", needsConnection: true }))).toBeUndefined();
  });

  it("counts writing when a writing was saved while the block was open", () => {
    const write = (attempts: BlockTime["attempts"]) => blockEntry(block({ kind: "write", attempts }));
    expect(write([written(at(0))])).toMatchObject({ skill: "writing", seconds: 300 });
    // Saved by leaving the block, after the last stretch ended.
    expect(write([written(at(6))])).toBeDefined();
    expect(write([])).toBeUndefined();
    expect(write([written("2026-01-15T08:59:59.000Z")])).toBeUndefined();
    expect(write([written(at(1), "retell")])).toBeUndefined();
    expect(write([written(at(1), "writing", "A2.1")])).toBeUndefined();
  });
  it("books at most twice the planned minutes of a block, however long the laptop slept", () => {
    expect(blockEntry(block({ stretches: hoursAsleep(8) }))?.seconds).toBe(1200);
    expect(blockEntry(block({ stretches: hoursAsleep(40) }))?.seconds).toBe(1200);
  });

  it("holds the limit for the day, so reopening the block does not start it again", () => {
    const ledger = [booked(700), booked(200)];
    expect(blockEntry(block({ ledger, stretches: hoursAsleep(1) }))?.seconds).toBe(300);
    expect(blockEntry(block({ ledger, stretches: [{ from: at(0), to: at(1) }] }))?.seconds).toBe(60);
  });

  it("counts booked time towards the limit of its stored day", () => {
    const moved = [booked(1200, { startedAt: "2026-01-13T09:00:00.000Z" })];
    expect(blockEntry(block({ ledger: moved }))).toBeUndefined();
  });

  it("returns nothing once the day is at the limit", () => {
    expect(blockEntry(block({ ledger: [booked(1200)] }))).toBeUndefined();
    expect(blockEntry(block({ ledger: [booked(5000)] }))).toBeUndefined();
  });

  it.each([
    ["another block", { skill: "grammar" as const }],
    ["another sublevel", { sublevelId: "A2.1" }],
    ["the day before", { day: "2026-01-14", startedAt: "2026-01-14T09:00:00.000Z" }],
  ])("does not count the time of %s towards the limit", (_name, over) => {
    expect(blockEntry(block({ ledger: [booked(1200, over)] }))?.seconds).toBe(300);
  });

  it("takes the local day of the moment the block was opened", () => {
    // 23:30 UTC on the 14th is the 15th in Germany.
    const late = [booked(1200, { startedAt: "2026-01-14T23:30:00.000Z" })];
    expect(blockEntry(block({ ledger: late }))).toBeUndefined();
  });

  it("takes the day of a block opened at 23:30 UTC from the clock, not from the UTC text", () => {
    const stretches = [{ from: "2026-01-14T23:30:00.000Z", to: "2026-01-14T23:35:00.000Z" }];
    expect(blockEntry(block({ stretches, ledger: [booked(1200)] }))).toBeUndefined();
  });
});

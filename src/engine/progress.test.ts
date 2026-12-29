import { describe, expect, it } from "vitest";
import type { ErrorEntry } from "../ports/error-log";
import type { LedgerEntry } from "../ports/ledger-store";
import { createFixedClock } from "../test/fakes/clock";
import { MAX_PATTERNS, thisMonday, weeklyPatterns, weeklyTime } from "./progress";

// Thursday 15 Jan 2026, 10:00 local (UTC+1). Its week is Monday the 12th to Sunday the 18th.
const clock = createFixedClock();

const time = (day: string, seconds: number, rest: Partial<LedgerEntry> = {}): LedgerEntry => ({
  day,
  startedAt: `${day}T09:00:00.000Z`,
  seconds,
  sublevelId: "A2.2",
  skill: "srs",
  ...rest,
});

const error = (at: string, rest: Partial<ErrorEntry> = {}): ErrorEntry => ({
  at,
  source: "coach",
  sublevelId: "A2.2",
  tags: ["case"],
  wrong: "mit der Hund",
  right: "mit dem Hund",
  ...rest,
});

describe("weeklyTime", () => {
  it("has nothing for an empty ledger", () => {
    expect(weeklyTime([], clock)).toEqual([]);
  });

  it("adds up each skill from Monday to Sunday, over all sublevels, newest week first", () => {
    const weeks = weeklyTime(
      [
        time("2026-01-11", 100),
        time("2026-01-12", 200),
        time("2026-01-18", 300, { sublevelId: "A2.1" }),
        time("2026-01-18", 50, { skill: "writing" }),
      ],
      clock,
    );
    expect(weeks.map((w) => [w.monday, w.seconds.srs, w.seconds.writing])).toEqual([
      ["2026-01-12", 500, 50],
      ["2026-01-05", 100, 0],
    ]);
  });

  it("keeps the day as stored, even where the clock's time zone would give another", () => {
    // 23:30 UTC on Sunday is Monday here, but it was stored as Sunday, in another time zone.
    const [week] = weeklyTime([time("2026-01-11", 60, { startedAt: "2026-01-11T22:00:00.000Z" })], clock);
    expect(week?.monday).toBe("2026-01-05");
  });

  it("splits time over the midnight that ends a week", () => {
    // Sunday 23:59 local.
    const weeks = weeklyTime([time("2026-01-11", 180, { startedAt: "2026-01-11T22:59:00.000Z" })], clock);
    expect(weeks.map((w) => [w.monday, w.seconds.srs])).toEqual([
      ["2026-01-12", 120],
      ["2026-01-05", 60],
    ]);
  });

  it("keeps a week that crosses the year together", () => {
    const weeks = weeklyTime([time("2025-12-29", 100), time("2026-01-04", 200)], clock);
    expect(weeks.map((w) => [w.monday, w.seconds.srs])).toEqual([["2025-12-29", 300]]);
  });

  it("names this week by its Monday, also on a Sunday", () => {
    expect(thisMonday(createFixedClock("2026-01-18T12:00:00.000Z"))).toBe("2026-01-12");
  });
});

describe("weeklyPatterns", () => {
  it("has nothing for an empty log", () => {
    expect(weeklyPatterns([], clock)).toEqual([]);
  });

  it("counts only this week, by the local day", () => {
    const patterns = weeklyPatterns(
      [
        error("2026-01-11T22:59:00.000Z"), // Sunday 23:59 local
        error("2026-01-11T23:00:00.000Z"), // Monday 00:00 local
        error("2026-01-18T22:59:00.000Z"), // Sunday 23:59 local
        error("2026-01-18T23:00:00.000Z"), // next Monday
      ],
      clock,
    );
    expect(patterns).toEqual([{ subject: { kind: "tag", tag: "case" }, count: 2, unconfirmed: 0 }]);
  });

  it("counts unconfirmed entries, says how many, and passes on no German form", () => {
    const patterns = weeklyPatterns(
      [error("2026-01-14T08:00:00.000Z"), error("2026-01-14T08:00:00.000Z", { unconfirmed: true, right: "" })],
      clock,
    );
    expect(patterns).toEqual([{ subject: { kind: "tag", tag: "case" }, count: 2, unconfirmed: 1 }]);
  });

  it("groups by grammar point, else by tag, and forgotten cards together; style is no error", () => {
    const at = "2026-01-14T08:00:00.000Z";
    const drill = { source: "drill", grammarPointId: "g-dative", tags: ["case", "gender"] } as const;
    const patterns = weeklyPatterns(
      [
        error(at, { ...drill, tags: [...drill.tags] }),
        error(at, { ...drill, tags: ["punctuation"] }),
        error(at, { ...drill, tags: ["case"] }),
        error(at, { source: "srs", tags: [] }),
        error(at, { source: "srs", tags: [] }),
        error(at, { tags: ["spelling"] }),
        error(at, { tags: ["style"] }),
      ],
      clock,
    );
    expect(patterns.map((p) => [p.subject, p.count])).toEqual([
      [{ kind: "grammar", grammarPointId: "g-dative" }, 3],
      [{ kind: "forgotten-word" }, 2],
      [{ kind: "tag", tag: "spelling" }, 1],
    ]);
  });

  it("counts an entry with two kinds and no grammar point once under each", () => {
    const patterns = weeklyPatterns([error("2026-01-14T08:00:00.000Z", { tags: ["case", "gender"] })], clock);
    expect(patterns).toEqual([
      { subject: { kind: "tag", tag: "case" }, count: 1, unconfirmed: 0 },
      { subject: { kind: "tag", tag: "gender" }, count: 1, unconfirmed: 0 },
    ]);
  });

  it("keeps only the most frequent", () => {
    const tags = ["case", "gender", "word-order", "verb-form", "spelling", "lexical"] as const;
    const errors = tags.map((tag) => error("2026-01-14T08:00:00.000Z", { tags: [tag] }));
    errors.push(error("2026-01-14T08:00:00.000Z", { tags: ["lexical"] }));
    const patterns = weeklyPatterns(errors, clock);
    expect(patterns).toHaveLength(MAX_PATTERNS);
    expect(patterns[0]?.subject).toEqual({ kind: "tag", tag: "lexical" });
  });
});

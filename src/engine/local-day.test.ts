import { describe, expect, it } from "vitest";
import { createFixedClock } from "../test/fakes/clock";
import { nextMidnight } from "./local-day";

describe("nextMidnight", () => {
  const next = (at: string) => new Date(nextMidnight(Date.parse(at), createFixedClock(at))).toISOString();

  it("is the first millisecond of the learner's next day", () => {
    expect(next("2026-01-15T09:00:00.000Z")).toBe("2026-01-15T23:00:00.000Z");
    expect(next("2026-01-15T22:59:59.999Z")).toBe("2026-01-15T23:00:00.000Z");
    expect(next("2026-01-15T23:00:00.000Z")).toBe("2026-01-16T23:00:00.000Z");
  });
});

import { describe, expect, it, vi } from "vitest";
import { createSystemClock } from "./clock";

describe("system clock", () => {
  it("gives the local calendar day and the offset of that instant", () => {
    const clock = createSystemClock();
    // Built from local parts, so the test holds in any time zone.
    const late = new Date(2026, 0, 5, 23, 59);
    const early = new Date(2026, 10, 25, 0, 0);
    expect(clock.localDay(late)).toEqual({ key: "2026-01-05", utcOffsetMinutes: -late.getTimezoneOffset() });
    expect(clock.localDay(early).key).toBe("2026-11-25");
  });

  it("reads the computer's time", () => {
    vi.useFakeTimers({ now: new Date(2026, 2, 1, 12, 0) });
    const clock = createSystemClock();
    expect(clock.now()).toEqual(new Date(2026, 2, 1, 12, 0));
    expect(clock.localDay().key).toBe("2026-03-01");
    vi.useRealTimers();
  });
});

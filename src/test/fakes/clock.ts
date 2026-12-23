import type { Clock } from "../../ports/clock";

export interface FixedClock extends Clock {
  advance(milliseconds: number): void;
}

/** A clock that only moves when told. The offset does not depend on the machine's time zone. */
export function createFixedClock(start = "2026-01-15T09:00:00.000Z", utcOffsetMinutes = 60): FixedClock {
  let time = Date.parse(start);
  return {
    now: () => new Date(time),
    localDay: (at = new Date(time)) => ({
      key: new Date(at.getTime() + utcOffsetMinutes * 60_000).toISOString().slice(0, 10),
      utcOffsetMinutes,
    }),
    advance: (milliseconds) => {
      time += milliseconds;
    },
  };
}

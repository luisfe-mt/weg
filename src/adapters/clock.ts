import type { Clock } from "../ports/clock";

const two = (n: number) => String(n).padStart(2, "0");

/** The computer's clock and time zone. */
export function createSystemClock(): Clock {
  return {
    now: () => new Date(),
    // The local getters use the offset in force at that instant, also across a time change.
    localDay: (at = new Date()) => ({
      key: `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
      utcOffsetMinutes: -at.getTimezoneOffset(),
    }),
  };
}

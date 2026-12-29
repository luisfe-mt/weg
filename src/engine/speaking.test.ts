import { describe, expect, it } from "vitest";
import { createFixedClock } from "../test/fakes/clock";
import { speakingParts } from "./speaking";

const DAY = 24 * 60 * 60 * 1000;
const online = { hasText: true, offline: false };

/** The days, from 0, that had a conversation when the learner opens the app on `opens`. */
function conversationDays(opens: (day: number) => boolean, days = 14) {
  const clock = createFixedClock();
  const held: string[] = [];
  const result: number[] = [];
  for (let day = 0; day < days; day++) {
    if (opens(day) && speakingParts({ ...online, conversations: held }, clock).conversation) {
      held.push(clock.now().toISOString());
      result.push(day);
    }
    clock.advance(DAY);
  }
  return result;
}

describe("speakingParts", () => {
  it("has a conversation on 3 days of each week over 14 days of daily use", () => {
    expect(conversationDays(() => true)).toEqual([0, 1, 2, 7, 8, 9]);
  });

  it("keeps 3 a week when the learner opens the app every other day", () => {
    expect(conversationDays((day) => day % 2 === 0)).toEqual([0, 2, 4, 8, 10, 12]);
  });

  it("gives a conversation on every day of a learner who comes twice a week", () => {
    const opens = (day: number) => day % 7 === 0 || day % 7 === 3;
    expect(conversationDays(opens)).toEqual([0, 3, 7, 10]);
  });

  const clock = createFixedClock("2026-01-15T09:00:00.000Z");
  const due = (conversations: string[]) => speakingParts({ ...online, conversations }, clock).conversation;
  const on = (day: string, time = "09:00") => `2026-01-${day}T${time}:00.000Z`;

  it("counts days, not conversations", () => {
    expect(due([on("13"), on("13", "10:00"), on("14"), on("14", "10:00")])).toBe(true);
  });

  it("stays a conversation day once one was held today", () => {
    expect(due([on("12"), on("13"), on("15")])).toBe(true);
    expect(due([on("12"), on("13"), on("14")])).toBe(false);
  });

  it("looks at the 6 days before today and no further, nor at days to come", () => {
    expect(due([on("09"), on("13"), on("14")])).toBe(false);
    expect(due([on("08"), on("13"), on("14")])).toBe(true);
    expect(due([on("13"), on("14"), on("16")])).toBe(true);
  });

  it("takes the local day", () => {
    // 23:30 UTC is already the next day an hour ahead: the 9th, inside the week.
    expect(due([on("08", "23:30"), on("13"), on("14")])).toBe(false);
  });

  it("drops the conversation offline and the retell without a text, never the shadowing", () => {
    const parts = (hasText: boolean, offline: boolean) => speakingParts({ hasText, offline, conversations: [] }, clock);
    expect(parts(true, false)).toEqual({ shadowing: true, retell: true, conversation: true });
    expect(parts(true, true)).toEqual({ shadowing: true, retell: true, conversation: false });
    expect(parts(false, false)).toEqual({ shadowing: true, retell: false, conversation: true });
  });
});

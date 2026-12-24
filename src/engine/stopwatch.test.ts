import { describe, expect, it } from "vitest";
import { createFixedClock } from "../test/fakes/clock";
import { createStopwatch, HEARTBEAT_MS, MAX_GAP_MS } from "./stopwatch";

const MINUTE = 60_000;
const at = (minutes: number) => new Date(Date.parse("2026-01-15T09:00:00.000Z") + minutes * MINUTE).toISOString();

function setup() {
  const clock = createFixedClock();
  const watch = createStopwatch(clock);
  /** Time passing with the heartbeat going. */
  const run = (ms: number) => {
    for (let left = ms; left > 0; left -= HEARTBEAT_MS) {
      clock.advance(Math.min(left, HEARTBEAT_MS));
      watch.beat();
    }
  };
  return { clock, watch, run };
}

describe("stopwatch", () => {
  it("counts the stretches between start and stop, not the time between them", () => {
    const { clock, watch, run } = setup();
    watch.start();
    run(5 * MINUTE);
    watch.stop();
    clock.advance(10 * MINUTE);
    watch.stop();
    watch.start();
    run(MINUTE);
    watch.start();
    run(MINUTE);
    expect(watch.seconds()).toBe(7 * 60);
    expect(watch.stretches()).toEqual([
      { from: at(0), to: at(5) },
      { from: at(15), to: at(17) },
    ]);
  });

  it("leaves out the time the computer slept, whatever is called first afterwards", () => {
    for (const wake of ["beat", "stop", "seconds"] as const) {
      const { clock, watch, run } = setup();
      watch.start();
      run(2 * MINUTE);
      clock.advance(8 * 60 * MINUTE);
      watch[wake]();
      run(MINUTE);
      expect(watch.seconds(), wake).toBe(wake === "stop" ? 120 : 180);
    }
  });

  it("keeps a silence of up to three minutes", () => {
    const { clock, watch } = setup();
    watch.start();
    clock.advance(MAX_GAP_MS);
    expect(MAX_GAP_MS).toBe(3 * MINUTE);
    expect(watch.seconds()).toBe(180);
  });

  it("has no time before it is started", () => {
    const { clock, watch } = setup();
    clock.advance(MINUTE);
    watch.beat();
    expect(watch.stretches()).toEqual([]);
    expect(watch.seconds()).toBe(0);
  });
});

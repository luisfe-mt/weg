// The time a learner really spends in a block, as stretches from one instant to another. Call
// `beat` often while it runs: a long silence means the computer slept, and that time is left out.
import type { Clock, IsoTime } from "../ports/clock";

/** How often the screen calls `beat`. */
export const HEARTBEAT_MS = 30_000;
/** A gap this long between two calls is not time on task: several heartbeats went missing. */
export const MAX_GAP_MS = 3 * 60_000;

export interface Stretch {
  from: IsoTime;
  to: IsoTime;
}

export interface Stopwatch {
  /** Does nothing while running. */
  start(): void;
  /** Does nothing while stopped. */
  stop(): void;
  beat(): void;
  /** The stretches so far, oldest first; a running one ends now. */
  stretches(): Stretch[];
  seconds(): number;
}

export function createStopwatch(clock: Clock): Stopwatch {
  const closed: [number, number][] = [];
  let from: number | undefined;
  /** When the running stretch was last seen to be alive. */
  let seen = 0;

  function beat() {
    if (from === undefined) return;
    const now = clock.now().getTime();
    if (now - seen > MAX_GAP_MS) {
      closed.push([from, seen]);
      from = now;
    }
    seen = now;
  }

  function all(): [number, number][] {
    beat();
    return from === undefined ? closed : [...closed, [from, seen]];
  }

  return {
    start() {
      if (from !== undefined) return;
      from = seen = clock.now().getTime();
    },
    stop() {
      if (from === undefined) return;
      beat();
      closed.push([from, seen]);
      from = undefined;
    },
    beat,
    stretches: () => all().map(([a, b]) => ({ from: new Date(a).toISOString(), to: new Date(b).toISOString() })),
    seconds: () => Math.round(all().reduce((sum, [a, b]) => sum + Math.max(0, b - a), 0) / 1000),
  };
}

// Progress and time are written one after the other, so that a later write never lands first and
// whoever reads afterwards can wait for them.
import { within } from "@/lib/within";
import type { Services } from "./types";

/** A write that takes longer is given up on, or nothing after it would ever be written or read. */
export const SAVE_LIMIT_MS = 10_000;

export class SaveLost extends Error {
  override name = "SaveLost";
  constructor() {
    super("A save did not finish in time.");
  }
}

const queues = new WeakMap<Services, Promise<unknown>>();
/** Services with a write given up on that no screen has spoken of since. */
const lost = new WeakSet<Services>();

/** Resolves when everything handed to `record` so far is done, whether it worked or not. */
export const settled = (services: Services): Promise<unknown> => queues.get(services) ?? Promise.resolve();

/** Whether a write was given up on since the last call. */
export const takeLost = (services: Services): boolean => lost.delete(services);

export function record(services: Services, write: () => Promise<void>): Promise<void> {
  const done = settled(services).then(() => within(write(), SAVE_LIMIT_MS, new SaveLost()));
  queues.set(
    services,
    done.catch((e: unknown) => {
      if (e instanceof SaveLost) lost.add(services);
    }),
  );
  return done;
}

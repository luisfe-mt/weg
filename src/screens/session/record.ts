// Progress and time are written one after the other, so that a later write never lands first and
// whoever reads afterwards can wait for them.
import type { Services } from "./types";

const queues = new WeakMap<Services, Promise<unknown>>();

/** Resolves when everything handed to `record` so far is done, whether it worked or not. */
export const settled = (services: Services): Promise<unknown> => queues.get(services) ?? Promise.resolve();

export function record(services: Services, write: () => Promise<void>): Promise<void> {
  const done = settled(services).then(write);
  queues.set(services, done.catch(() => {}));
  return done;
}

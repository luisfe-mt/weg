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
/** The newest write of each thing that is replaced as a whole. */
const newest = new WeakMap<Services, Map<string, () => Promise<void>>>();

/** Resolves when everything handed to `record` so far is done, whether it worked or not. */
export const settled = (services: Services): Promise<unknown> => queues.get(services) ?? Promise.resolve();

/** Whether a write was given up on since the last call. */
export const takeLost = (services: Services): boolean => lost.delete(services);

/**
 * What to say about a save that did not work. One that was given up on may still arrive, so it gets
 * the `unsure` message, which does not claim that nothing was saved.
 */
export const notSaved = <T,>(e: unknown, failed: T, unsure: T): T => (e instanceof SaveLost ? unsure : failed);

/**
 * For a save that adds a row, and so must not run twice. A second try after the limit waits for the
 * first one, which may still arrive. Only a write that failed is run anew.
 */
export function once(write: () => Promise<void>): () => Promise<void> {
  let work: Promise<void> | undefined;
  return () =>
    (work ??= write().catch((e: unknown) => {
      work = undefined;
      throw e;
    }));
}

/**
 * `replaces` names what the write sets as a whole. A write that was given up on can still arrive,
 * over a newer one: then the newest is written again.
 */
export function record(services: Services, write: () => Promise<void>, replaces?: string): Promise<void> {
  const latest = newest.get(services) ?? new Map<string, () => Promise<void>>();
  newest.set(services, latest);
  if (replaces) latest.set(replaces, write);

  const done = settled(services).then(() => {
    const work = write();
    return within(work, SAVE_LIMIT_MS, new SaveLost()).catch((e: unknown) => {
      if (e instanceof SaveLost && replaces) {
        const writeAgain = () => {
          const current = latest.get(replaces)!;
          if (current !== write) record(services, current, replaces).catch(() => {});
        };
        // It may also fail late, and then there is nothing to put right.
        work.then(writeAgain, () => {});
      }
      throw e;
    });
  });
  queues.set(
    services,
    done.catch((e: unknown) => {
      if (e instanceof SaveLost) lost.add(services);
    }),
  );
  return done;
}

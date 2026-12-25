// One answer is saved in up to two steps: the card with its review, then the error. A step that succeeded is not repeated, so trying again
// cannot log a review twice. What is not saved yet is remembered outside the block, so that leaving
// the session does not drop it: the next word block saves it before it looks for cards.
import type { ReviewResult } from "@/engine/scheduler";
import { once, record } from "../record";
import type { Services } from "../types";

export interface Save {
  /** Resolves when everything is stored. A call while one is running waits for that one. */
  run(): Promise<void>;
  /** Whether a step is stored already. Such an answer counts, even if the rest never follows. */
  started(): boolean;
}

const waiting = new WeakMap<Services, Save>();

export function saveOf(services: Services, { card, review, error }: ReviewResult): Save {
  // Each `once`: a try after the time limit must not log a review twice.
  const steps = [
    once(() => services.reviews.appendWithCard(card, review)),
    ...(error ? [once(() => services.errors.add([error]))] : []),
  ];
  const total = steps.length;
  let running: Promise<void> | undefined;
  async function store() {
    while (steps[0]) {
      await record(services, steps[0]);
      steps.shift();
    }
    if (waiting.get(services) === save) waiting.delete(services);
  }
  const save: Save = {
    run: () => (running ??= store().finally(() => (running = undefined))),
    started: () => steps.length < total,
  };
  waiting.set(services, save);
  return save;
}

export const unsaved = (services: Services): Save | undefined => waiting.get(services);

export const giveUp = (services: Services): void => void waiting.delete(services);

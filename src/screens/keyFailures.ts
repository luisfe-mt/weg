// Key saves that failed. Kept outside the Settings screen, because the answer can come after the
// learner has left it. By address: it can also come after another provider was chosen.
import { useCallback, useSyncExternalStore } from "react";
import type { ProviderSettings } from "@/ports/provider-settings";

/** `unsure`: the save was given up on and may still arrive. */
export type KeyFailures = Record<string, { detail: string; unsure?: boolean }>;

const NONE: KeyFailures = {};
const stored = new WeakMap<ProviderSettings, KeyFailures>();
const listeners = new Set<() => void>();
const newest = new WeakMap<ProviderSettings, Record<string, number>>();

/** Numbers a save. The answer is false once a newer key for that address is being saved. */
export function numberSave(provider: ProviderSettings, address: string): () => boolean {
  const numbers = newest.get(provider) ?? {};
  newest.set(provider, numbers);
  const mine = (numbers[address] = (numbers[address] ?? 0) + 1);
  return () => numbers[address] === mine;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useKeyFailures(provider: ProviderSettings | undefined) {
  const failures = useSyncExternalStore(subscribe, () => (provider && stored.get(provider)) || NONE);
  const change = useCallback(
    (update: (all: KeyFailures) => KeyFailures) => {
      if (!provider) return;
      stored.set(provider, update(stored.get(provider) ?? NONE));
      for (const listener of listeners) listener();
    },
    [provider],
  );
  return [failures, change] as const;
}

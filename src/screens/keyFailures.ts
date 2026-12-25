// Key saves that failed. Kept outside the Settings screen, because the answer can come after the
// learner has left it. By address: it can also come after another provider was chosen.
import { useCallback, useSyncExternalStore } from "react";
import type { ProviderSettings } from "@/ports/provider-settings";

export type KeyFailures = Record<string, { detail: string }>;

const NONE: KeyFailures = {};
const stored = new WeakMap<ProviderSettings, KeyFailures>();
const listeners = new Set<() => void>();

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

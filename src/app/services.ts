// The composition root: the one place that knows which adapter stands behind each port. Creating
// the services opens nothing; a store opens the database when it is first used.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { createSystemClock } from "@/adapters/clock";
import { createAiGateway } from "@/adapters/ai/gateway";
import { createGrammarCheck } from "@/adapters/grammar-check";
import { createLemmaSource } from "@/adapters/lemma-tables";
import { createProviderSettings } from "@/adapters/provider-settings";
import { createWindowsSpeech } from "@/adapters/speech-tts";
import { createAiCallLog } from "@/adapters/sqlite/ai-call-log";
import { createAttemptStore } from "@/adapters/sqlite/attempt-store";
import { createCardStore } from "@/adapters/sqlite/card-store";
import type { GetDb } from "@/adapters/sqlite/database";
import { createErrorLog } from "@/adapters/sqlite/error-log";
import { createKnownLemmas } from "@/adapters/sqlite/known-lemmas";
import { createLedgerStore } from "@/adapters/sqlite/ledger-store";
import { createReviewLog } from "@/adapters/sqlite/review-log";
import { createSettingsStore } from "@/adapters/sqlite/settings-store";
import { createTextStore } from "@/adapters/sqlite/text-store";
import { getDb } from "@/lib/db";
import type { AttemptStore } from "@/ports/attempt-store";
import type { Clock } from "@/ports/clock";
import type { Services } from "@/screens/session/types";

/**
 * A block that is closed saves what was written without waiting for it. `list` waits for such
 * saves, so that whoever asks afterwards finds them.
 */
function awaitingSaves(store: AttemptStore): AttemptStore {
  const saving = new Set<Promise<unknown>>();
  return {
    save: (attempt) => {
      const saved = store.save(attempt);
      // A failed save is the caller's to report.
      const settled: Promise<unknown> = saved.catch(() => {}).finally(() => saving.delete(settled));
      saving.add(settled);
      return saved;
    },
    list: async (filter) => {
      await Promise.all(saving);
      return store.list(filter);
    },
  };
}

/** The parameters are for tests; the app takes the defaults. One object for the life of the app. */
export function createServices({
  db = getDb,
  invoke = tauriInvoke,
  clock = createSystemClock(),
}: { db?: GetDb; invoke?: typeof tauriInvoke; clock?: Clock } = {}): Services {
  const settings = createSettingsStore(db);
  const speech = createWindowsSpeech(invoke);
  const ai = createAiGateway({ callLog: createAiCallLog(db), settings, invoke, now: () => clock.now() });
  const notYet = () => Promise.reject(new Error("Recording is not built yet (#44)"));
  return {
    clock,
    settings,
    cards: createCardStore(db),
    reviews: createReviewLog(db),
    ledger: createLedgerStore(clock, db),
    errors: createErrorLog(db),
    texts: createTextStore(db),
    attempts: awaitingSaves(createAttemptStore(db)),
    known: createKnownLemmas(db),
    lemmas: createLemmaSource(),
    ai: { complete: ai.complete, transcribe: notYet },
    provider: createProviderSettings(invoke),
    grammarCheck: createGrammarCheck(invoke),
    speech: { ...speech, record: notYet },
  };
}

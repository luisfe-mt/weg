// The composition root: the one place that knows which adapter stands behind each port. Creating
// the services opens nothing; a store opens the database when it is first used.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { createSystemClock } from "@/adapters/clock";
import { createAiGateway } from "@/adapters/ai/gateway";
import { createTranscriber } from "@/adapters/ai/transcribe";
import { createDataExport } from "@/adapters/export";
import { createGrammarCheck } from "@/adapters/grammar-check";
import { createLemmaSource } from "@/adapters/lemma-tables";
import { createPronunciationSource } from "@/adapters/pronunciation-table";
import { createProviderSettings } from "@/adapters/provider-settings";
import { createRecorder } from "@/adapters/recorder";
import { createWindowsSpeech } from "@/adapters/speech-tts";
import { transcriptConfidence } from "@/engine/transcript-confidence";
import { createAiCallLog } from "@/adapters/sqlite/ai-call-log";
import { createAttemptStore } from "@/adapters/sqlite/attempt-store";
import { createCardStore } from "@/adapters/sqlite/card-store";
import type { GetDb } from "@/adapters/sqlite/database";
import { createErrorLog } from "@/adapters/sqlite/error-log";
import { createGateStore } from "@/adapters/sqlite/gate-store";
import { createKnownLemmas } from "@/adapters/sqlite/known-lemmas";
import { createLedgerStore } from "@/adapters/sqlite/ledger-store";
import { createReviewLog } from "@/adapters/sqlite/review-log";
import { createSettingsStore } from "@/adapters/sqlite/settings-store";
import { createTextStore } from "@/adapters/sqlite/text-store";
import { getDb } from "@/lib/db";
import { within } from "@/lib/within";
import type { AttemptStore } from "@/ports/attempt-store";
import type { Clock } from "@/ports/clock";
import type { Services } from "@/screens/session/types";

/** A save that takes longer is no longer waited for. */
const SAVE_WAIT_MS = 5000;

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
      // A save that hangs is waited for once, and no longer than this.
      const waited = [...saving];
      await within(Promise.all(waited), SAVE_WAIT_MS, new Error("late")).catch(() => {
        for (const save of waited) saving.delete(save);
      });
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
  // The tables with entries that could not be read since the app started.
  const damaged = new Set<string>();
  const onDamaged = (table: string) => void damaged.add(table);
  const settings = createSettingsStore(db, onDamaged);
  const recorder = createRecorder(invoke);
  const speech = createWindowsSpeech(invoke, recorder.sound);
  const callLog = createAiCallLog(db);
  const ai = createAiGateway({ callLog, settings, invoke, now: () => clock.now() });
  const { transcribe } = createTranscriber({
    callLog,
    settings,
    invoke,
    now: () => clock.now(),
    rate: transcriptConfidence,
  });
  const provider = createProviderSettings(invoke);
  return {
    dataExport: createDataExport({ provider, db, invoke }),
    damaged: () => [...damaged].sort(),
    clock,
    settings,
    cards: createCardStore(db, onDamaged),
    reviews: createReviewLog(db, onDamaged),
    ledger: createLedgerStore(clock, db, onDamaged),
    errors: createErrorLog(db, onDamaged),
    texts: createTextStore(db, onDamaged),
    attempts: awaitingSaves(createAttemptStore(db, onDamaged)),
    gates: createGateStore(db, onDamaged),
    known: createKnownLemmas(db),
    lemmas: createLemmaSource(),
    pronunciations: createPronunciationSource(),
    ai: { complete: ai.complete, transcribe },
    provider,
    grammarCheck: createGrammarCheck(invoke),
    speech: { ...speech, record: recorder.record },
  };
}

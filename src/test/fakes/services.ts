// Every service a screen can be given, all fake. A new field in Services gets its fake here.
import type { Services } from "../../screens/session/types";
import { createScriptedAiGateway } from "./ai-gateway";
import { createFixedClock } from "./clock";
import { createFakeDataExport } from "./data-export";
import { createFakeGateStore } from "./gate-store";
import { createFakeGrammarCheck } from "./grammar-check";
import { createFakeProviderSettings } from "./provider-settings";
import { createFakeSpeech } from "./speech";
import * as stores from "./stores";

export function createFakeServices(): Services {
  const cards = stores.createCardStore();
  const clock = createFixedClock();
  return {
    clock,
    settings: stores.createSettingsStore(),
    cards,
    reviews: stores.createReviewLog(cards),
    ledger: stores.createLedgerStore(clock),
    errors: stores.createErrorLog(),
    texts: stores.createTextStore(),
    attempts: stores.createAttemptStore(),
    gates: createFakeGateStore(),
    dataExport: createFakeDataExport(),
    known: stores.createKnownLemmas(),
    lemmas: stores.createLemmaSource(),
    pronunciations: stores.createPronunciationSource(),
    ai: createScriptedAiGateway(),
    provider: createFakeProviderSettings(),
    grammarCheck: createFakeGrammarCheck(),
    speech: createFakeSpeech(),
  };
}

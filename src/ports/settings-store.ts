import type { L1 } from "./ai-gateway";
import type { SessionProgress } from "./session";

/** Non-secret settings and small pieces of state. API keys never go here (ADR 0003). */
export interface Settings {
  currentSublevelId: string;
  explanationLanguage: L1;
  dailyMinutes: number;
  /** Where today's session stopped. */
  sessionProgress: SessionProgress;
  /** specVersion last seen per sublevel id. */
  specVersionsSeen: Record<string, number>;
}

export interface SettingsStore {
  /** undefined until first set; the caller chooses the default. */
  get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
  set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
}

import type { L1 } from "./ai-gateway";
import type { IsoTime } from "./clock";
import type { GateRun, OpenVisit, SessionProgress, WritingState } from "./session";

/** Non-secret settings and small pieces of state. API keys never go here (ADR 0003). */
export interface Settings {
  currentSublevelId: string;
  explanationLanguage: L1;
  dailyMinutes: number;
  /** When true, nothing leaves the laptop. */
  offlineMode: boolean;
  /** Set once, when the placement test is done; it cannot be retaken. */
  placement: { sublevelId: string; completedAt: IsoTime };
  /** Where today's session stopped. */
  sessionProgress: SessionProgress;
  /** The visit to a block that has not been booked yet; null when there is none. */
  openVisit: OpenVisit | null;
  writing: WritingState;
  gateRun: GateRun;
  /** The same for the Write screen, so that practice never replaces the session's state. */
  practiceWriting: WritingState;
  /** specVersion last seen per sublevel id. */
  specVersionsSeen: Record<string, number>;
}

export interface SettingsStore {
  /** undefined until first set; the caller chooses the default. */
  get<K extends keyof Settings>(key: K): Promise<Settings[K] | undefined>;
  set<K extends keyof Settings>(key: K, value: Settings[K]): Promise<void>;
}

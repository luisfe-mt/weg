import type { Role } from "./ai-gateway";
import type { IsoTime } from "./clock";

/** One provider call. Deliberately has no field for a request or response body. */
export interface AiCall {
  at: IsoTime;
  role: Role | "transcribe";
  model: string;
  /** null for transcription, which has no prompt. */
  promptVersion: string | null;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  /** Absent when the price is not known. */
  costEstimate?: number;
}

export interface AiCallLog {
  add(call: AiCall): Promise<void>;
  /** Oldest first. */
  list(filter?: { since?: IsoTime }): Promise<AiCall[]>;
}

import type { L1 } from "./ai-gateway.ts";

/** Speech made by `synthesize`. `path` means something only to the voice that made it. */
export interface AudioClip {
  path: string;
}

/** The learner's own recording. It stays on the laptop. */
export interface Recording {
  path: string;
}

export type RecordingKind = "shadow" | "retell" | "talk" | "gate" | "mensch";

export type VoiceStatus =
  | { state: "ready" }
  | { state: "needs-download"; sizeMb: number }
  /** The computer has no German voice. `help` says how the learner adds one. */
  | { state: "no-voice"; help: Record<L1, string> }
  | { state: "unavailable" };

export interface SpeechOutput {
  status(): Promise<VoiceStatus>;
  /** Fetches the voice after the learner agrees. `onProgress` gets 0 to 1. */
  download(onProgress?: (share: number) => void): Promise<void>;
  /** `speed` 1 is normal, 0.8 is slower. Rejects unless status is "ready". */
  synthesize(text: string, speed?: number): Promise<AudioClip>;
  /** Resolves when playback ends, or early when `signal` aborts it. */
  play(clip: AudioClip | Recording, opts?: { signal?: AbortSignal }): Promise<void>;
}

export interface SpeechInput {
  /** Starts recording; `stop` ends it and saves the file (push-to-talk). */
  record(kind: RecordingKind): Promise<{ stop(): Promise<Recording> }>;
}

export type Speech = SpeechOutput & SpeechInput;

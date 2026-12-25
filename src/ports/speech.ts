import type { L1 } from "./ai-gateway";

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

export interface ActiveRecording {
  /** Ends the recording and saves the file. */
  stop(): Promise<Recording>;
  /**
   * Switches the microphone off. Saves nothing if `stop` was not called yet; a save already under
   * way is not undone. For a screen that is left mid-recording.
   */
  cancel(): void;
  /**
   * Resolves when the microphone goes off, also when nobody asked: the recording grew too long or
   * the microphone was pulled out. `stop` still saves what there is.
   */
  ended: Promise<void>;
}

export interface SpeechInput {
  /** Starts recording (push-to-talk). Rejects without a microphone or permission to use it. */
  record(kind: RecordingKind): Promise<ActiveRecording>;
}

export type Speech = SpeechOutput & SpeechInput;

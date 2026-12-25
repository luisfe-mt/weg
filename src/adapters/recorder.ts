// Push-to-talk recording. The sound goes straight to Rust, which keeps it on the laptop
// (src-tauri/src/audio.rs); only the path of the saved file comes back.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { SpeechInput } from "../ports/speech";

/** Enough for speech, and small: about a quarter of a megabyte a minute. */
const BITS_PER_SECOND = 32_000;
/**
 * Rust refuses a file over 10 MiB (`MAX_RECORDING_BYTES` in audio.rs), and the whole take would
 * be lost. Recording ends by itself half a MiB earlier, after some 40 minutes.
 */
const STOP_AT_BYTES = 9.5 * 1024 * 1024;
/** Sound kept for replaying, about an hour of speech. Older takes are only on disk. */
const BYTES_KEPT = 16 * 1024 * 1024;

export interface Recorder extends SpeechInput {
  /** The sound of a recording saved since the app started, so the learner can hear it again. */
  sound(path: string): Blob | undefined;
}

export function createRecorder(invoke: typeof tauriInvoke = tauriInvoke): Recorder {
  const sounds = new Map<string, Blob>();
  let bytesKept = 0;
  const keep = (path: string, sound: Blob) => {
    sounds.set(path, sound);
    bytesKept += sound.size;
    // A Map lists the oldest first. The newest is kept however large it is.
    for (const [old, blob] of sounds) {
      if (bytesKept <= BYTES_KEPT || old === path) break;
      sounds.delete(old);
      bytesKept -= blob.size;
    }
  };

  return {
    sound: (path) => sounds.get(path),
    record: async (kind) => {
      // Rejects when there is no microphone or the learner says no.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Switches the microphone off.
      const release = () => stream.getTracks().forEach((track) => track.stop());
      const chunks: Blob[] = [];
      let recorder: MediaRecorder;
      let stopped: Promise<void>;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: "audio/webm",
          audioBitsPerSecond: BITS_PER_SECOND,
        });
        let size = 0;
        recorder.ondataavailable = (event) => {
          chunks.push(event.data);
          size += event.data.size;
          if (size >= STOP_AT_BYTES && recorder.state !== "inactive") recorder.stop();
        };
        // Set up before the start: a recorder also stops by itself when the microphone is pulled out.
        stopped = new Promise((resolve) => {
          recorder.onstop = () => {
            release();
            resolve();
          };
        });
        // A piece every second, so that the size is known while recording.
        recorder.start(1000);
      } catch (error) {
        release();
        throw error;
      }

      let cancelled = false;
      const save = async () => {
        if (recorder.state !== "inactive") recorder.stop();
        await stopped;
        const sound = new Blob(chunks, { type: "audio/webm" });
        const bytes = new Uint8Array(await sound.arrayBuffer());
        const path = await invoke<unknown>("save_recording", bytes, { headers: { kind } }).catch(
          (reason: unknown) => {
            // Rust rejects with { kind }, such as "too_long".
            const why = (reason as { kind?: unknown } | null)?.kind;
            throw new Error(`Recording failed: ${typeof why === "string" ? why : "unknown"}`);
          },
        );
        if (typeof path !== "string") throw new Error("Recording failed: unknown");
        keep(path, sound);
        return { path };
      };
      // Letting go of the button twice saves one file. A failed save is forgotten, so that the
      // next `stop` tries again with the same sound.
      let saved: ReturnType<typeof save> | undefined;
      return {
        stop: () => {
          if (cancelled) return Promise.reject(new Error("Recording failed: cancelled"));
          return (saved ??= save().catch((error: unknown) => {
            saved = undefined;
            throw error;
          }));
        },
        cancel: () => {
          cancelled = true;
          if (recorder.state !== "inactive") recorder.stop();
          // Not left to `onstop`: the microphone must be off now.
          release();
        },
        ended: stopped,
      };
    },
  };
}

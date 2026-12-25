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

export function createRecorder(invoke: typeof tauriInvoke = tauriInvoke): SpeechInput {
  return {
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

      const save = async () => {
        if (recorder.state !== "inactive") recorder.stop();
        await stopped;
        const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
        const path = await invoke<unknown>("save_recording", bytes, { headers: { kind } }).catch(
          (reason: unknown) => {
            // Rust rejects with { kind }, such as "too_long".
            const why = (reason as { kind?: unknown } | null)?.kind;
            throw new Error(`Recording failed: ${typeof why === "string" ? why : "unknown"}`);
          },
        );
        if (typeof path !== "string") throw new Error("Recording failed: unknown");
        return { path };
      };
      // Letting go of the button twice saves one file. A failed save is forgotten, so that the
      // next `stop` tries again with the same sound.
      let saved: ReturnType<typeof save> | undefined;
      return {
        stop: () =>
          (saved ??= save().catch((error: unknown) => {
            saved = undefined;
            throw error;
          })),
      };
    },
  };
}

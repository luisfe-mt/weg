import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { SpeechOutput } from "@/ports/speech";

const ADD_GERMAN_VOICE = {
  en: "Windows has no German voice yet. Open Settings > Time & language > Speech. Under Manage voices, select Add voices, choose German (Germany) and select Add. When the download is done, restart Weg.",
  es: "Windows todavía no tiene una voz en alemán. Abre Configuración > Hora e idioma > Voz. En Administrar voces, selecciona Agregar voces, elige Alemán (Alemania) y selecciona Agregar. Cuando termine la descarga, reinicia Weg.",
};

/** Enough to replay the lines of one block; older sound is dropped to free memory. */
const CLIPS_KEPT = 20;

/**
 * Speech with the voice built into Windows. Rust makes the sound and keeps no file; it is held
 * here and played in the window. Another voice is another adapter for the same port.
 */
export function createWindowsSpeech(invoke: typeof tauriInvoke = tauriInvoke): SpeechOutput {
  const clips = new Map<string, Blob>();
  let made = 0;
  let stop = () => {};

  return {
    status: async () => {
      const state = await invoke<unknown>("voice_status").catch(() => undefined);
      if (state === "ready") return { state: "ready" };
      if (state === "no_voice") return { state: "no-voice", help: ADD_GERMAN_VOICE };
      return { state: "unavailable" };
    },

    download: async () => {
      throw new Error("The Windows voice has nothing to download");
    },

    synthesize: async (text, speed = 1) => {
      const wav = await invoke<unknown>("synthesize_speech", { text, speed }).catch((reason: unknown) => {
        // Rust rejects with { kind }, such as "no_voice" or "too_long".
        const kind = (reason as { kind?: unknown } | null)?.kind;
        throw new Error(`Speech failed: ${typeof kind === "string" ? kind : "unknown"}`);
      });
      if (!(wav instanceof ArrayBuffer)) throw new Error("Speech failed: no sound");
      const path = `speech:${++made}`;
      clips.set(path, new Blob([wav], { type: "audio/wav" }));
      clips.delete(`speech:${made - CLIPS_KEPT}`);
      return { path };
    },

    play: async (clip, { signal } = {}) => {
      stop();
      const wav = clips.get(clip.path);
      if (!wav) throw new Error("This sound can no longer be played");
      if (signal?.aborted) return;
      const url = URL.createObjectURL(wav);
      const audio = new Audio(url);
      let finish = () => {};
      try {
        await new Promise<void>((resolve, reject) => {
          finish = () => {
            audio.pause();
            resolve();
          };
          stop = finish;
          signal?.addEventListener("abort", finish);
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("The sound could not be played"));
          audio.play().catch(reject);
        });
      } finally {
        signal?.removeEventListener("abort", finish);
        URL.revokeObjectURL(url);
      }
    },
  };
}

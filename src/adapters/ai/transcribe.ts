// `AiGateway.transcribe`: the Rust command `transcribe` reads the saved recording, adds the key
// and sends it to the learner's provider. No sound, key or address passes through here.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { sanitizeAiText } from "../../lib/sanitize";
import type { AiCallLog } from "../../ports/ai-call-log";
import type { AiFailureKind, AiGateway, SegmentStats, TranscriptConfidence } from "../../ports/ai-gateway";
import type { SettingsStore } from "../../ports/settings-store";
import { AiGatewayError } from "./gateway";

/**
 * Far above the largest recording audio.rs takes: 10 MiB is about 45 minutes, some 50,000
 * characters. The default limit of `sanitizeAiText` would cut such a transcript without a word.
 */
const MAX_TRANSCRIPT_LENGTH = 200_000;

/** For the call log. Rust chooses the model that is really asked (net.rs). */
const MODEL = "whisper-large-v3-turbo";

// The kinds NetError in src-tauri/src/net.rs can reject with that are the provider's side.
const RUST_KINDS: Record<string, AiFailureKind> = {
  no_key: "no-key",
  rate_limited: "rate-limited",
  http: "http",
  network: "network",
  too_large: "invalid-output",
  no_text: "invalid-output",
};

/** Rust has checked the numbers; this only holds what it returns to the form expected. */
function isStats(value: unknown): value is SegmentStats {
  const s = value as Partial<SegmentStats> | null;
  return [s?.avgLogprob, s?.noSpeechProb, s?.compressionRatio].every(Number.isFinite);
}

export function createTranscriber(deps: {
  callLog: AiCallLog;
  /** Read before every send, for offline mode. */
  settings: Pick<SettingsStore, "get">;
  invoke?: typeof tauriInvoke;
  now?: () => Date;
  /** The rule of src/engine/transcript-confidence.ts, handed in: adapters do not import the engine. */
  rate: (segments: readonly SegmentStats[] | null) => TranscriptConfidence;
}): Pick<AiGateway, "transcribe"> {
  const { callLog, settings, rate, invoke = tauriInvoke, now = () => new Date() } = deps;

  type Reply = { text?: unknown; segments?: unknown } | null;

  /** One request to the provider. `plain` asks without the numbers that say how sure it is. */
  const ask = async (path: string, plain: boolean): Promise<Reply> => {
    // Before every send. If the setting cannot be read, its error ends the call: when in doubt,
    // nothing is sent.
    if (await settings.get("offlineMode")) {
      throw new AiGatewayError("offline", "Offline mode is on, so nothing was sent");
    }
    const at = now();
    const log = async () => {
      try {
        await callLog.add({
          at: at.toISOString(),
          role: "transcribe",
          model: MODEL,
          promptVersion: null,
          // Transcription is priced by the second, not by the token.
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: Math.max(0, now().getTime() - at.getTime()),
        });
      } catch {
        console.warn("The AI call could not be written to the log");
      }
    };

    let reply: Reply;
    try {
      reply = await invoke<Reply>("transcribe", { path, plain });
    } catch (reason) {
      const { kind, status } = (reason ?? {}) as { kind?: unknown; status?: unknown };
      // The file was refused on this computer: nothing was sent, and the provider is not at fault.
      if (kind === "bad_recording" || kind === "too_long") {
        throw new Error(`The recording could not be sent: ${kind}`, { cause: reason });
      }
      // Without a key or provider nothing was sent either.
      if (kind !== "no_key") await log();
      throw new AiGatewayError(
        RUST_KINDS[String(kind)] ?? "network",
        undefined,
        typeof status === "number" ? status : undefined,
      );
    }
    await log();
    return reply;
  };

  return {
    transcribe: async (recording) => {
      // A provider that refuses the request for the numbers is asked once for the text alone.
      const reply = await ask(recording.path, false).catch((error: unknown) => {
        const refused = error instanceof AiGatewayError && (error.status === 400 || error.status === 422);
        if (!refused) throw error;
        return ask(recording.path, true);
      });
      if (typeof reply?.text !== "string") {
        throw new AiGatewayError("invalid-output", "The provider did not give a usable transcript");
      }
      const { segments } = reply;
      const text = sanitizeAiText(reply.text, MAX_TRANSCRIPT_LENGTH);
      // With no words left there is nothing to be sure of, whatever the numbers say.
      // Punctuation alone is what the recogniser writes for noise.
      const stats = /[\p{L}\p{N}]/u.test(text) && Array.isArray(segments) && segments.every(isStats) ? segments : null;
      return { text, confidence: rate(stats) };
    },
  };
}

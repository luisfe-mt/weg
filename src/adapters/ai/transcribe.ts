// `AiGateway.transcribe`: the Rust command `transcribe` reads the saved recording, adds the key
// and sends it to the learner's provider. No sound, key or address passes through here.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { sanitizeAiText } from "../../lib/sanitize";
import type { AiCallLog } from "../../ports/ai-call-log";
import type { AiFailureKind, AiGateway } from "../../ports/ai-gateway";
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
};

function readText(body: string): string | undefined {
  try {
    const text = (JSON.parse(body) as { text?: unknown } | null)?.text;
    return typeof text === "string" ? sanitizeAiText(text, MAX_TRANSCRIPT_LENGTH) : undefined;
  } catch {
    return undefined;
  }
}

export function createTranscriber(deps: {
  callLog: AiCallLog;
  /** Read before every send, for offline mode. */
  settings: Pick<SettingsStore, "get">;
  invoke?: typeof tauriInvoke;
  now?: () => Date;
}): Pick<AiGateway, "transcribe"> {
  const { callLog, settings, invoke = tauriInvoke, now = () => new Date() } = deps;

  return {
    transcribe: async (recording) => {
      // If the setting cannot be read, its error ends the call: when in doubt, nothing is sent.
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

      let reply: { body: string };
      try {
        reply = await invoke<{ body: string }>("transcribe", { path: recording.path });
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
      const text = readText(reply.body);
      if (text === undefined) {
        throw new AiGatewayError("invalid-output", "The provider did not give a usable transcript");
      }
      return { text };
    },
  };
}

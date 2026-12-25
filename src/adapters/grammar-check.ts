import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { sanitizeAiText } from "@/lib/sanitize";
import type { GrammarCheck, GrammarMatch } from "@/ports/grammar-check";
import type { SettingsStore } from "@/ports/settings-store";

const unexpected = () => new Error("LanguageTool sent an answer that Weg cannot read");

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw unexpected();
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw unexpected();
  return value;
}

function text(value: unknown): string {
  if (typeof value !== "string") throw unexpected();
  return sanitizeAiText(value);
}

function position(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) throw unexpected();
  return value;
}

/** Reads the answer of /v2/check for a text of `length` characters. */
function matches(body: string, length: number): GrammarMatch[] {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw unexpected();
  }
  return list(record(json).matches).map((item) => {
    const match = record(item);
    const rule = record(match.rule);
    const offset = position(match.offset, length);
    return {
      offset,
      length: position(match.length, length - offset),
      message: text(match.message),
      replacements: list(match.replacements).map((r) => text(record(r).value)),
      ruleId: text(rule.id),
      categoryId: text(record(rule.category).id),
    };
  });
}

export function createGrammarCheck(
  /** Read before every send, for offline mode. */
  settings: Pick<SettingsStore, "get">,
  invoke: typeof tauriInvoke = tauriInvoke,
): GrammarCheck {
  return {
    check: async (checked) => {
      // If the setting cannot be read, its error ends the call: when in doubt, nothing is sent.
      if (await settings.get("offlineMode")) throw new Error("Grammar check failed: offline");
      const body = await invoke<string>("grammar_check", { text: checked }).catch((reason: unknown) => {
        // Rust rejects with { kind }, such as "network" or "too_long".
        const kind = (reason as { kind?: unknown } | null)?.kind;
        throw new Error(`Grammar check failed: ${typeof kind === "string" ? kind : "unknown"}`);
      });
      return matches(body, checked.length);
    },
  };
}

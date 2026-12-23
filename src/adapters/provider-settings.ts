import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { ProviderSettings } from "@/ports/provider-settings";

export function createProviderSettings(invoke: typeof tauriInvoke = tauriInvoke): ProviderSettings {
  // Rust rejects with a fixed sentence as a plain string. It becomes an Error like any other.
  const call = <T>(command: string, args?: Record<string, string>) =>
    invoke<T>(command, args).catch((reason: unknown) => {
      throw new Error(String(reason));
    });
  return {
    getProvider: async () => (await call<string | null>("get_provider")) ?? undefined,
    setProvider: (baseUrl) => call("set_provider", { baseUrl }),
    saveKey: (baseUrl, key) => call("set_api_key", { provider: baseUrl, key }),
    hasKey: (baseUrl) => call("has_api_key", { provider: baseUrl }),
    deleteKey: (baseUrl) => call("delete_api_key", { provider: baseUrl }),
  };
}

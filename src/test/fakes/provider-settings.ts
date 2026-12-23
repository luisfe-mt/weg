import type { ProviderSettings } from "../../ports/provider-settings";

/** Keeps the provider and which URLs have a key, never the key. Does not check the URL. */
export function createFakeProviderSettings(initial?: string): ProviderSettings {
  let provider = initial;
  const withKey = new Set<string>();
  return {
    getProvider: async () => provider,
    setProvider: async (baseUrl) => {
      provider = baseUrl;
    },
    saveKey: async (baseUrl) => void withKey.add(baseUrl),
    hasKey: async (baseUrl) => withKey.has(baseUrl),
    deleteKey: async (baseUrl) => void withKey.delete(baseUrl),
  };
}

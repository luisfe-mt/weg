/**
 * The AI provider and its key (ADR 0003). A provider is named by its base URL, and a key is
 * filed under that URL, so changing the provider never sends an old key to a new address.
 * No method returns a key: once saved, it stays in the Rust core.
 */
export interface ProviderSettings {
  /** The saved base URL, or undefined until one is set. */
  getProvider(): Promise<string | undefined>;
  /** Rejects unless the URL is https://, or http:// on localhost or 127.0.0.1. */
  setProvider(baseUrl: string): Promise<void>;
  saveKey(baseUrl: string, key: string): Promise<void>;
  hasKey(baseUrl: string): Promise<boolean>;
  deleteKey(baseUrl: string): Promise<void>;
}

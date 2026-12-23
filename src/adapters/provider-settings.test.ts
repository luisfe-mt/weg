import { describe, expect, it, vi } from "vitest";
import { createProviderSettings } from "./provider-settings";

const url = "https://api.groq.com/openai/v1";

function setUp(reply: (command: string) => Promise<unknown>) {
  const invoke = vi.fn(reply);
  return { invoke, provider: createProviderSettings(invoke as never) };
}

describe("provider settings adapter", () => {
  it("calls the Rust commands with their argument names", async () => {
    const { invoke, provider } = setUp(async () => null);
    await provider.setProvider(url);
    await provider.saveKey(url, "test-key-not-real");
    await provider.hasKey(url);
    await provider.deleteKey(url);
    expect(invoke.mock.calls).toEqual([
      ["set_provider", { baseUrl: url }],
      ["set_api_key", { provider: url, key: "test-key-not-real" }],
      ["has_api_key", { provider: url }],
      ["delete_api_key", { provider: url }],
    ]);
  });

  it("reads the saved provider, or undefined when there is none", async () => {
    await expect(setUp(async () => url).provider.getProvider()).resolves.toBe(url);
    await expect(setUp(async () => null).provider.getProvider()).resolves.toBeUndefined();
  });

  it("turns a refusal into an Error", async () => {
    const { provider } = setUp(() => Promise.reject("Use an https:// address."));
    await expect(provider.setProvider("x")).rejects.toThrow(new Error("Use an https:// address."));
  });
});

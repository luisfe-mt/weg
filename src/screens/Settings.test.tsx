import { act, fireEvent, render, screen, cleanup, renderHook } from "@testing-library/react";
import { useKeyFailures } from "./keyFailures";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiFailureKind } from "@/ports/ai-gateway";
import type { ProviderSettings } from "@/ports/provider-settings";
import { aiError, createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFakeProviderSettings } from "@/test/fakes/provider-settings";
import { createFakeServices } from "@/test/fakes/services";
import { KeyNotSaved } from "./KeyNotSaved";
import { Settings } from "./Settings";
import source from "./Settings.tsx?raw";
import { SAVE_LIMIT_MS } from "./session/record";

const GROQ = "https://api.groq.com/openai/v1";
const OTHER = "https://ai.example.org/v1";
const KEY = "test-key-not-real";
const WORKS = { errors: [] };

/** The screen with fake services; `address` is the provider saved before, `key` whether it has one. */
async function setUp({ address, key, coach }: { address?: string; key?: boolean; coach?: Script["coach"] } = {}) {
  const provider = createFakeProviderSettings(address);
  if (address && key) await provider.saveKey(address, KEY);
  const ai = createScriptedAiGateway(coach && { coach });
  const services = { ...createFakeServices(), provider, ai };
  const view = render(<Settings services={services} />);
  // Loading is over when the provider can be chosen.
  await vi.waitFor(() => expect(screen.getByRole("radio", { name: "Groq (free)" })).toBeEnabled());
  if (address) await screen.findByText(address);
  if (key) await screen.findByText("Key saved");
  return { ...view, services, provider, ai };
}

/** Everything in the page, attributes included. */
const markup = (node: Node) => new XMLSerializer().serializeToString(node);

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const keyField = () => screen.getByLabelText<HTMLInputElement>(/^API key/);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saveKey = (value: string) => {
  type(/^API key/, value);
  click("Save key");
};
const chooseCustom = (url: string) => {
  fireEvent.click(screen.getByRole("radio", { name: "Another OpenAI-compatible provider" }));
  type("Base URL", url);
};
const saveCustom = (url: string) => {
  chooseCustom(url);
  click("Save provider");
};
const chooseGroq = () => fireEvent.click(screen.getByRole("radio", { name: "Groq (free)" }));
const status = () => screen.getByRole("status");
const announced = (text: RegExp) => vi.waitFor(() => expect(status()).toHaveTextContent(text));
/** Lets every promise that can settle do so. */
const settle = () => act(() => new Promise<void>((done) => setTimeout(done)));
/** A promise the test settles by hand, to stand for a slow command. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const alertText = (text: RegExp) => vi.waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(text));

describe("Settings: provider", () => {
  it("saves the Groq preset", async () => {
    const { provider } = await setUp();
    expect(screen.getByRole("radio", { name: "Groq (free)" })).toBeChecked();
    expect(keyField()).toBeDisabled();
    expect(screen.getByText("Save the provider first.")).toHaveAttribute("lang", "en");
    click("Save provider");
    await announced(/Provider saved\./);
    expect(await provider.getProvider()).toBe(GROQ);
    expect(keyField()).toBeEnabled();
    expect(screen.getByText(/Create a free key at console\.groq\.com/)).toBeInTheDocument();
  });

  it("saves a custom address and files the key under the spelling Rust stored", async () => {
    const { provider } = await setUp();
    const set = provider.setProvider;
    provider.setProvider = (url) => set(url.replace(/\/$/, ""));
    const save = vi.spyOn(provider, "saveKey");
    saveCustom(`  ${OTHER}/  `);
    expect(await screen.findByText(OTHER)).toBeInTheDocument();
    expect(screen.getByLabelText("Base URL")).toHaveValue(OTHER);
    expect(screen.getByText(/No key saved for this address/)).toBeInTheDocument();
    saveKey(KEY);
    await screen.findByText("Key saved");
    expect(save).toHaveBeenCalledWith(OTHER, KEY);
  });

  it("shows the saved provider after a restart", async () => {
    await setUp({ address: OTHER, key: true });
    expect(screen.getByRole("radio", { name: "Another OpenAI-compatible provider" })).toBeChecked();
    expect(screen.getByLabelText("Base URL")).toHaveValue(OTHER);
  });

  it("says what to do when an address is refused, and keeps the old provider", async () => {
    const { provider } = await setUp({ address: GROQ });
    provider.setProvider = () => Promise.reject(new Error("Use an https:// address."));
    saveCustom("http://ai.example.org");
    await alertText(/The provider was not saved\. Check the address/);
    expect(screen.getByRole("alert")).toHaveTextContent("Use an https:// address.");
    expect(screen.getByText(GROQ)).toBeInTheDocument();
  });

  it("says so when the saved provider cannot be read", async () => {
    const services = createFakeServices();
    services.provider.getProvider = () => Promise.reject(new Error("no config"));
    render(<Settings services={services} />);
    await alertText(/could not be read\. Restart Weg/);
    expect(keyField()).toBeDisabled();
    expect(button("Save provider")).toBeEnabled();
  });

  it.each(["http://localhost:11434/v1", "http://127.0.0.1:1234/v1"])("explains the dummy key for %s", async (url) => {
    await setUp({ address: url });
    expect(screen.getByText(/needs no real key/)).toHaveTextContent("at least 8 characters");
  });

  it.each([OTHER, "https://localhost.example.org/v1"])("does not mention a dummy key for %s", async (url) => {
    await setUp({ address: url });
    expect(screen.queryByText(/needs no real key/)).not.toBeInTheDocument();
  });
});

describe("Settings: key", () => {
  it("clears the field at once and keeps the key out of the page and the console", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level));
    const { provider, container } = await setUp({ address: GROQ });
    const save = vi.spyOn(provider, "saveKey");
    expect(keyField()).toHaveAttribute("type", "password");
    expect(keyField()).toHaveAttribute("autocomplete", "off");
    saveKey(`  ${KEY} `);
    // Before the save has answered.
    expect(keyField()).toHaveValue("");
    expect(await screen.findByText("Key saved")).toBeInTheDocument();
    expect(save).toHaveBeenCalledExactlyOnceWith(GROQ, KEY);
    expect(markup(container)).not.toContain(KEY);
    expect(keyField()).toHaveValue("");
    expect(keyField()).toHaveFocus();
    expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(KEY);
    logs.forEach((log) => log.mockRestore());
  });

  it("never puts the key in a DOM attribute while it is typed", async () => {
    const { container } = await setUp({ address: GROQ });
    type(/^API key/, KEY);
    expect(markup(container)).not.toContain(KEY);
  });

  it("says Key saved only when the store has it", async () => {
    const { provider } = await setUp({ address: GROQ });
    // The save succeeds, and the store has not answered yet.
    const has = vi.fn(() => new Promise<boolean>(() => {}));
    provider.hasKey = has;
    saveKey(KEY);
    await vi.waitFor(() => expect(has).toHaveBeenCalledWith(GROQ));
    expect(screen.queryByText("Key saved")).not.toBeInTheDocument();
  });

  it("asks for a key when the field is empty", async () => {
    const { provider } = await setUp({ address: GROQ });
    const save = vi.spyOn(provider, "saveKey");
    saveKey("   ");
    await alertText(/Paste a key first/);
    expect(save).not.toHaveBeenCalled();
  });

  it("says what to do when a key is refused, without repeating it", async () => {
    const { provider, container } = await setUp({ address: GROQ });
    provider.saveKey = async (_url, key) => {
      throw new Error(`That does not look like an API key: ${key}`);
    };
    saveKey(KEY);
    await alertText(/The key was not saved\. Copy it again/);
    expect(screen.getByRole("alert")).toHaveTextContent("does not look like an API key: [key]");
    expect(markup(container)).not.toContain(KEY);
    expect(keyField()).toHaveValue("");
    expect(keyField()).toHaveFocus();
  });

  it("reports an unavailable key store, and claims neither a key nor none", async () => {
    const provider = createFakeProviderSettings(GROQ);
    provider.hasKey = () => Promise.reject(new Error("The Windows Credential Manager could not be used."));
    render(<Settings services={{ ...createFakeServices(), provider }} />);
    await alertText(/Credential Manager could not be used.*Restart Weg/);
    expect(screen.queryByText("Key saved")).not.toBeInTheDocument();
    expect(screen.queryByText(/No key saved/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete key" })).not.toBeInTheDocument();
  });

  it("deletes the key and leaves the focus on the key field", async () => {
    const { provider } = await setUp({ address: GROQ, key: true });
    click("Delete key");
    expect(await screen.findByText(/No key saved/)).toBeInTheDocument();
    expect(await provider.hasKey(GROQ)).toBe(false);
    expect(screen.queryByText("Key saved")).not.toBeInTheDocument();
    expect(keyField()).toHaveFocus();
  });

  it("says so when the key cannot be deleted", async () => {
    const { provider } = await setUp({ address: GROQ, key: true });
    provider.deleteKey = () => Promise.reject(new Error("locked"));
    click("Delete key");
    await alertText(/The key was not deleted/);
    expect(screen.getByText("Key saved")).toBeInTheDocument();
  });

  it("offers to delete the old key after a switch, and does not carry a pasted one over", async () => {
    const { provider } = await setUp({ address: GROQ, key: true });
    type(/^API key/, "pasted-for-groq");
    saveCustom(OTHER);
    expect(await screen.findByText(/A key for your earlier provider/)).toBeInTheDocument();
    expect(screen.getByText(GROQ)).toBeInTheDocument();
    expect(keyField()).toHaveValue("");
    expect(await provider.hasKey(GROQ)).toBe(true);
    click("Delete old key");
    await vi.waitFor(() => expect(screen.queryByText(/A key for your earlier provider/)).not.toBeInTheDocument());
    expect(await provider.hasKey(GROQ)).toBe(false);
  });

  it("offers nothing when the earlier provider had no key", async () => {
    await setUp({ address: GROQ });
    saveCustom(OTHER);
    await screen.findByText(/No key saved for this address/);
    expect(screen.queryByRole("button", { name: "Delete old key" })).not.toBeInTheDocument();
  });
});

describe("Settings: checking the key", () => {
  it("sends one short sentence and says the key was accepted", async () => {
    const { ai } = await setUp({ address: GROQ, key: true, coach: [WORKS] });
    expect(ai.calls).toEqual([]);
    expect(screen.getByText(/sends a short test request/)).toBeInTheDocument();
    click("Check key");
    await announced(/The provider accepted the key\./);
    expect(ai.calls).toMatchObject([{ role: "coach", input: { text: "Ich lerne Deutsch." } }]);
  });

  it.each<[number | undefined, RegExp]>([
    [401, /refused your key\. Paste it again below and save it\..*Pégala otra vez abajo/],
    [403, /refused your key/],
    [500, /cannot be reached or has a fault.*No se puede contactar/],
    [503, /cannot be reached or has a fault/],
    [400, /refused the request\. Try again later/],
    [404, /refused the request/],
    [undefined, /refused the request/],
  ])("tells what a refusal with status %s means", async (status, message) => {
    await setUp({ address: GROQ, key: true, coach: [Object.assign(aiError("http"), { status })] });
    click("Check key");
    await alertText(message);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it.each<[string, AiFailureKind, RegExp]>([
    ["no key", "no-key", /No key was found.*save it/],
    ["no connection", "network", /cannot be reached or has a fault\. Check your internet connection/],
    ["offline mode", "offline", /Offline mode is on.*Turn it off/],
    ["a rate limit", "rate-limited", /Wait a minute/],
    ["a blocked role", "role-blocked", /could not be checked/],
    ["a spent budget", "budget-exceeded", /could not be checked/],
    ["an unusable answer", "invalid-output", /cannot tell whether the key works/],
  ])("says what to do with %s", async (_name, kind, message) => {
    await setUp({ address: GROQ, key: true, coach: [aiError(kind)] });
    click("Check key");
    await alertText(message);
    expect(screen.queryByText(/accepted the key/)).not.toBeInTheDocument();
  });

  it("shows a provider error as sanitised plain text", async () => {
    await setUp({ address: GROQ, key: true, coach: [new Error("bad \u202e<img src=x>\u200b thing")] });
    click("Check key");
    await alertText(/The check failed\. Restart Weg/);
    expect(screen.getByText("bad <img src=x> thing")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("drops the answer about a key that has since been deleted", async () => {
    const { ai } = await setUp({ address: GROQ, key: true });
    let answer = () => {};
    const waiting = new Promise<void>((done) => (answer = done));
    const calls = vi.fn(async () => {
      await waiting;
      throw aiError("http");
    });
    ai.complete = calls;
    click("Check key");
    click("Check key");
    expect(status()).toHaveTextContent("Checking…");
    expect(calls).toHaveBeenCalledOnce();
    click("Delete key");
    await screen.findByText(/No key saved/);
    answer();
    await settle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
  });

  it("goes on checking the current key while an old one is deleted", async () => {
    const { provider, ai } = await setUp({ address: GROQ, key: true });
    await provider.saveKey(OTHER, KEY);
    // Visit the other provider so that its old key is offered, then come back.
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    await screen.findByText("Key saved");
    chooseGroq();
    click("Save provider");
    await screen.findByRole("button", { name: "Check key" });
    const slow = later<never>();
    ai.complete = () => slow.promise;
    click("Check key");
    click("Delete old key");
    await announced(/Key deleted/);
    expect(status()).toHaveTextContent("Checking…");
    slow.reject(aiError("network"));
    await alertText(/cannot be reached/);
  });

  it.each([OTHER, "http://localhost:11434/v1"])("offers no check for %s, only for Groq", async (address) => {
    await setUp({ address, key: true });
    expect(screen.queryByRole("button", { name: "Check key" })).not.toBeInTheDocument();
    expect(screen.queryByText(/sends a short test request/)).not.toBeInTheDocument();
    expect(button("Delete key")).toBeEnabled();
  });

  it.each([
    ["accepted", WORKS, /accepted the key/],
    ["refused", aiError("http"), /refused the request/],
  ])("forgets an %s result when the provider changes", async (_name, reply, message) => {
    await setUp({ address: GROQ, key: true, coach: [reply] });
    click("Check key");
    await screen.findByText(message);
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it.each([
    ["accepted", WORKS, /accepted the key/],
    ["refused", aiError("http"), /refused the request/],
  ])("forgets an %s result when a new key is saved", async (_name, reply, message) => {
    await setUp({ address: GROQ, key: true, coach: [reply] });
    click("Check key");
    await screen.findByText(message);
    saveKey(KEY);
    await announced(/New key saved/);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });
});

describe("Settings: a key is only filed under the address the key form shows", () => {
  /** Groq saved with a key, and every key saved from now on. */
  async function groqSaved() {
    const { provider } = await setUp({ address: GROQ, key: true });
    return { provider, save: vi.spyOn(provider, "saveKey") };
  }

  it("names the saved address on the key field", async () => {
    await groqSaved();
    expect(screen.getByLabelText(`API key for ${GROQ}`)).toBeEnabled();
    expect(screen.queryByText("Save the provider first.")).not.toBeInTheDocument();
  });

  it("closes the key form while another provider is chosen but not saved", async () => {
    const { provider, save } = await groqSaved();
    chooseCustom(OTHER);
    expect(keyField()).toBeDisabled();
    expect(screen.getByText("Save the provider first.")).toBeInTheDocument();
    saveKey("key-for-the-other-one");
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(await provider.hasKey(GROQ)).toBe(true);
    // Back to what is saved: open again, for Groq.
    chooseGroq();
    expect(keyField()).toBeEnabled();
  });

  it("closes the key form as soon as the saved address is edited after pasting", async () => {
    const { provider } = await setUp({ address: OTHER });
    const save = vi.spyOn(provider, "saveKey");
    type(/^API key/, KEY);
    type("Base URL", "https://new.example.org/v1");
    expect(keyField()).toBeDisabled();
    click("Save key");
    await settle();
    expect(save).not.toHaveBeenCalled();
    click("Save provider");
    await screen.findByText("API key for https://new.example.org/v1");
    expect(keyField()).toHaveValue("");
  });

  it("files the key under Groq after switching away and back", async () => {
    const { save } = await groqSaved();
    type(/^API key/, KEY);
    chooseCustom(OTHER);
    chooseGroq();
    click("Save key");
    await announced(/New key saved/);
    expect(save).toHaveBeenCalledExactlyOnceWith(GROQ, KEY);
  });

  it("closes the key form while a provider save is running", async () => {
    const { provider, save } = await groqSaved();
    const slow = later<void>();
    const real = provider.setProvider;
    const set = vi.fn((url: string) => slow.promise.then(() => real(url)));
    provider.setProvider = set;
    saveCustom(OTHER);
    click("Save provider");
    expect(set).toHaveBeenCalledOnce();
    // Even back on the saved choice: the provider is about to change.
    chooseGroq();
    expect(keyField()).toBeDisabled();
    saveKey(KEY);
    expect(save).not.toHaveBeenCalled();
    slow.resolve();
    await announced(/Provider saved/);
    expect(keyField()).toHaveValue("");
  });

  it("keeps the key form closed after a failed provider save", async () => {
    const { provider, save } = await groqSaved();
    provider.setProvider = () => Promise.reject(new Error("refused"));
    saveCustom(OTHER);
    await alertText(/The provider was not saved/);
    expect(keyField()).toBeDisabled();
    saveKey(KEY);
    await settle();
    expect(save).not.toHaveBeenCalled();
    chooseGroq();
    expect(screen.getByLabelText(`API key for ${GROQ}`)).toBeEnabled();
  });

  it("shows the new provider even if it cannot be read back", async () => {
    const { provider, save } = await groqSaved();
    provider.getProvider = () => Promise.reject(new Error("no config"));
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    saveKey(KEY);
    await announced(/Your key is saved/);
    expect(save).toHaveBeenCalledExactlyOnceWith(OTHER, KEY);
  });

  /** Groq's key save is still running when the other provider is saved. */
  async function switchDuringSave() {
    const { provider } = await groqSaved();
    const slow = later<void>();
    const save = vi.fn<typeof provider.saveKey>(() => slow.promise);
    provider.saveKey = save;
    saveKey(KEY);
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    return { provider, slow, save };
  }
  const EARLIER = /The key for your earlier provider was not saved\. To try again, choose that provider/;

  it("says nothing about a slow key save that succeeds after a switch", async () => {
    const { slow, save } = await switchDuringSave();
    slow.resolve();
    await settle();
    expect(save).toHaveBeenCalledExactlyOnceWith(GROQ, KEY);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(status()).not.toHaveTextContent(/key saved|key is saved/i);
  });

  it("reports a key save that fails after a switch, naming the earlier provider", async () => {
    const { slow } = await switchDuringSave();
    slow.reject(new Error(`locked ${KEY}`));
    await alertText(EARLIER);
    expect(screen.getByRole("alert")).toHaveTextContent(`${GROQ}: locked [key]`);
    expect(screen.getByRole("alert")).not.toHaveTextContent("paste it here");
    // Back at that provider it reads as any failed save.
    chooseGroq();
    click("Save provider");
    await screen.findByText(`API key for ${GROQ}`);
    expect(screen.queryByText(EARLIER)).not.toBeInTheDocument();
  });

  it("reports a key save that fails while the provider is being switched", async () => {
    const { provider } = await groqSaved();
    const key = later<void>();
    const change = later<void>();
    const set = provider.setProvider;
    provider.saveKey = () => key.promise;
    provider.setProvider = (url) => change.promise.then(() => set(url));
    saveKey(KEY);
    saveCustom(OTHER);
    key.reject(new Error("locked"));
    await alertText(/The key was not saved/);
    change.resolve();
    await alertText(EARLIER);
  });

  /** Groq's replacement key and the other provider's first key both fail to save. */
  async function twoFailedSaves() {
    const { provider, slow } = await switchDuringSave();
    const second = later<void>();
    provider.saveKey = () => second.promise;
    saveKey("the-other-key");
    slow.reject(new Error("first failure"));
    second.reject(new Error("second failure"));
    await vi.waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    return { provider };
  }

  it("reports two failed key saves for two providers", async () => {
    await twoFailedSaves();
    const [first, second] = screen.getAllByRole("alert");
    expect(first).toHaveTextContent(EARLIER);
    expect(first).toHaveTextContent(`${GROQ}: first failure`);
    expect(second).toHaveTextContent(/The key was not saved\. Copy it again/);
    expect(second).toHaveTextContent("second failure");
  });

  it("removes only the failure of the address whose old key is deleted", async () => {
    await twoFailedSaves();
    click("Delete old key");
    await announced(/Key deleted/);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("second failure");
  });

  it("still answers an empty Save key while another provider's save hangs", async () => {
    await switchDuringSave();
    click("Save key");
    await alertText(/Paste a key first/);
  });

  it("keeps the alert of a failed key save when the same provider is saved again", async () => {
    const { provider } = await groqSaved();
    provider.saveKey = () => Promise.reject(new Error("locked"));
    saveKey(KEY);
    await alertText(/The key was not saved/);
    click("Save provider");
    await announced(/Provider saved/);
    expect(screen.getByRole("alert")).toHaveTextContent("The key was not saved");
  });

  it("drops a seen failure when another provider is saved", async () => {
    const { provider } = await groqSaved();
    provider.saveKey = () => Promise.reject(new Error("locked"));
    saveKey(KEY);
    await alertText(/The key was not saved/);
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["the next save", () => saveKey(KEY)],
    ["deleting the key", () => click("Delete key")],
  ])("drops a failed save at %s", async (_name, act) => {
    const { provider } = await groqSaved();
    const save = provider.saveKey;
    provider.saveKey = () => Promise.reject(new Error("locked"));
    saveKey(KEY);
    await alertText(/The key was not saved/);
    provider.saveKey = save;
    act();
    await settle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([
    ["is only chosen", () => chooseGroq()],
    [
      "is still saving",
      (provider: ProviderSettings) => {
        provider.setProvider = () => new Promise<void>(() => {});
        click("Save provider");
      },
    ],
    [
      "failed to save",
      () => {
        chooseGroq();
        click("Save provider");
      },
    ],
  ])("keeps the focus on the screen after Delete old key while another provider %s", async (_name, close) => {
    const { provider } = await setUp({ address: GROQ, key: true });
    saveCustom(OTHER);
    await screen.findByRole("button", { name: "Delete old key" });
    provider.setProvider = () => Promise.reject(new Error("refused"));
    close(provider);
    await settle();
    expect(keyField()).toBeDisabled();
    button("Delete old key").focus();
    click("Delete old key");
    expect(screen.getByRole("heading", { name: "AI provider" })).toHaveFocus();
  });

  it("puts the focus on the key field after Delete old key when the form is open", async () => {
    await setUp({ address: GROQ, key: true });
    saveCustom(OTHER);
    await screen.findByRole("button", { name: "Delete old key" });
    click("Delete old key");
    expect(keyField()).toHaveFocus();
  });

  it.each([
    ["succeeds", undefined],
    ["fails", new Error("locked")],
  ])("says nothing about a slow deletion that %s after a switch", async (_name, error) => {
    const { provider } = await groqSaved();
    const slow = later<void>();
    provider.deleteKey = () => slow.promise;
    click("Delete key");
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    if (error) slow.reject(error);
    else slow.resolve();
    await settle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(status()).not.toHaveTextContent("Key deleted");
  });

  it("clears the key message of the earlier provider on a switch", async () => {
    const { provider } = await groqSaved();
    provider.deleteKey = () => Promise.reject(new Error("locked"));
    click("Delete key");
    await alertText(/The key was not deleted/);
    saveCustom(OTHER);
    await screen.findByText(`API key for ${OTHER}`);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("Settings: messages", () => {
  it("confirms a first key, then a replacement", async () => {
    await setUp({ address: GROQ });
    saveKey(KEY);
    await announced(/Your key is saved\./);
    saveKey("another-test-key");
    await announced(/New key saved\. It replaced the old one\./);
  });

  it("confirms a deleted key", async () => {
    await setUp({ address: GROQ, key: true });
    click("Delete key");
    await announced(/Key deleted\./);
  });

  it("does not ask for a key after a second press of Save key", async () => {
    const { provider } = await setUp({ address: GROQ });
    const slow = later<void>();
    const save = provider.saveKey;
    provider.saveKey = async (url, key) => {
      await slow.promise;
      await save(url, key);
    };
    saveKey(KEY);
    // While the first save runs, and again when it is done.
    click("Save key");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    slow.resolve();
    await screen.findByText("Key saved");
    click("Save key");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(status()).toHaveTextContent("Nothing was pasted, so your saved key has not changed.");
  });

  it("says nothing was pasted and keeps the old key", async () => {
    const { provider } = await setUp({ address: GROQ, key: true });
    const save = vi.spyOn(provider, "saveKey");
    saveKey("  ");
    await announced(/Nothing was pasted, so your saved key has not changed\..*tu clave guardada no ha cambiado/);
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Key saved")).toBeInTheDocument();
  });

  it.each([
    ["editing the minutes", () => type("Daily minutes", "90")],
    ["saving the minutes", () => click("Save minutes")],
    ["picking a language", () => fireEvent.click(screen.getByRole("radio", { name: "English" }))],
    ["pressing Save key with nothing pasted", () => click("Save key")],
  ])("still shows that the key check runs after %s", async (_name, act) => {
    const { ai } = await setUp({ address: GROQ, key: true });
    const slow = later<never>();
    ai.complete = () => slow.promise;
    click("Check key");
    act();
    await settle();
    expect(status()).toHaveTextContent("Checking…");
    slow.reject(aiError("http"));
    await alertText(/refused the request/);
    expect(status()).not.toHaveTextContent("Checking…");
  });

  it("keeps a message that arrived during a check that then fails", async () => {
    const { ai } = await setUp({ address: GROQ, key: true });
    const slow = later<never>();
    ai.complete = () => slow.promise;
    click("Check key");
    click("Save minutes");
    await announced(/Saved\./);
    slow.reject(aiError("http"));
    await alertText(/refused the request/);
    expect(status()).toHaveTextContent("Saved.");
  });

  it("marks edited minutes as not saved until they are", async () => {
    const services = createFakeServices();
    await services.settings.set("dailyMinutes", 90);
    render(<Settings services={services} />);
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toHaveValue(90));
    const mark = () => screen.queryByText(/Not saved yet\. Press “Save minutes” to keep this value\./);
    expect(mark()).not.toBeInTheDocument();
    type("Daily minutes", "60");
    expect(mark()).toBeInTheDocument();
    type("Daily minutes", "90");
    expect(mark()).not.toBeInTheDocument();
    type("Daily minutes", "60");
    click("Save minutes");
    await announced(/Saved\./);
    expect(mark()).not.toBeInTheDocument();
  });

  it("replaces the note on the default once the value is edited", async () => {
    await setUp();
    await screen.findByText(/75 minutes is only the default/);
    type("Daily minutes", "90");
    expect(screen.getByText(/keep this value/)).toBeInTheDocument();
    expect(screen.queryByText(/75 minutes is only the default/)).not.toBeInTheDocument();
  });

  it("uses one status region that is always in the page", async () => {
    await setUp({ address: GROQ });
    const region = status();
    expect(region).toBeEmptyDOMElement();
    saveKey(KEY);
    await announced(/Your key is saved/);
    click("Save provider");
    await announced(/Provider saved/);
    expect(status()).toBe(region);
  });

  it("marks a problem with a sign and a border, not only a colour", async () => {
    await setUp({ address: GROQ });
    expect(screen.getByText(/Create a free key/).closest("[role=alert]")).toBeNull();
    saveKey("");
    const alert = screen.getByRole("alert");
    expect(alert.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(alert).toHaveClass("border-2");
  });

  it("shows our message for an address without https://", async () => {
    const { provider } = await setUp();
    const set = vi.fn(() => Promise.reject(new Error("Use an https:// address.")));
    provider.setProvider = set;
    saveCustom("example.org/v1");
    await alertText(/it starts with https:\/\//);
    expect(set).toHaveBeenCalledWith("example.org/v1");
  });
});

describe("Settings: language, minutes and disclosure", () => {
  it("discloses what is sent in both languages until one is chosen, then in that one", async () => {
    const { services } = await setUp();
    expect(screen.getByText(/text or audio of one task/).textContent).toBe(
      "When you are online, Weg sends the text or audio of one task to the AI provider you chose. A task can include the list of German words you already know. Weg also sends the texts you write, and the written form of what you say, to LanguageTool (api.languagetool.org) to check the grammar. Apart from that, your progress and your recordings stay on this computer.",
    );
    expect(screen.getByText(/texto o el audio de una tarea/).textContent).toBe(
      "Cuando hay conexión, Weg envía el texto o el audio de una tarea al proveedor de IA que hayas elegido. Una tarea puede incluir la lista de palabras alemanas que ya conoces. Weg también envía los textos que escribes, y la versión escrita de lo que dices, a LanguageTool (api.languagetool.org) para revisar la gramática. Aparte de eso, tu progreso y tus grabaciones se quedan en este equipo.",
    );
    expect(screen.getByText(/text or audio of one task/)).toHaveAttribute("lang", "en");
    expect(screen.getByText(/texto o el audio de una tarea/)).toHaveAttribute("lang", "es");
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    await vi.waitFor(() => expect(screen.queryByText(/text or audio of one task/)).not.toBeInTheDocument());
    expect(screen.getByText(/texto o el audio de una tarea/)).toBeInTheDocument();
    expect(await services.settings.get("explanationLanguage")).toBe("es");
  });

  it("says equipo, never ordenador, for the computer", () => {
    // The source, because no single state of the screen shows every message.
    expect(source).not.toMatch(/ordenador/i);
  });

  it("shows the saved language and minutes", async () => {
    const services = createFakeServices();
    await services.settings.set("explanationLanguage", "en");
    await services.settings.set("dailyMinutes", 90);
    render(<Settings services={services} />);
    await vi.waitFor(() => expect(screen.getByRole("radio", { name: "English" })).toBeChecked());
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toHaveValue(90));
    expect(screen.queryByText(/texto o el audio/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument();
  });

  it("keeps a language picked while the saved one was still loading", async () => {
    const services = createFakeServices();
    const slow = later<"en">();
    const get = services.settings.get;
    services.settings.get = ((key) =>
      key === "explanationLanguage" ? slow.promise : get(key)) as typeof services.settings.get;
    render(<Settings services={services} />);
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    await announced(/Guardado/);
    slow.resolve("en");
    await settle();
    expect(screen.getByRole("radio", { name: "Español" })).toBeChecked();
  });

  it("starts at 75 minutes and saves 45 to 120", async () => {
    const { services } = await setUp();
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toHaveValue(75));
    expect(await services.settings.get("dailyMinutes")).toBeUndefined();
    expect(screen.getByText(/Not saved yet: 75 minutes is only the default/)).toBeInTheDocument();
    for (const minutes of [45, 120]) {
      type("Daily minutes", String(minutes));
      click("Save minutes");
      await announced(/Saved\./);
      expect(screen.queryByText(/Not saved yet/)).not.toBeInTheDocument();
      expect(await services.settings.get("dailyMinutes")).toBe(minutes);
    }
  });

  it.each(["44", "121", "60.5", ""])("does not ask to keep %j minutes", async (minutes) => {
    await setUp();
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toBeEnabled());
    type("Daily minutes", minutes);
    const notes = () => screen.queryByText(/keep this value|only the default/);
    expect(notes()).not.toBeInTheDocument();
    click("Save minutes");
    await alertText(/Enter a whole number/);
    expect(notes()).not.toBeInTheDocument();
  });

  it.each(["45", "120"])("asks to keep %s minutes, the edge of the range", async (minutes) => {
    await setUp();
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toBeEnabled());
    type("Daily minutes", minutes);
    expect(screen.getByText(/keep this value/)).toBeInTheDocument();
  });

  it.each(["44", "121", "60.5", ""])("does not save %j minutes", async (minutes) => {
    const { services } = await setUp();
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toBeEnabled());
    type("Daily minutes", minutes);
    click("Save minutes");
    await alertText(/Enter a whole number from 45 to 120/);
    expect(await services.settings.get("dailyMinutes")).toBeUndefined();
  });

  it("reports settings that cannot be saved", async () => {
    const { services } = await setUp();
    services.settings.set = () => Promise.reject(new Error("disk full"));
    await vi.waitFor(() => expect(button("Save minutes")).toBeEnabled());
    click("Save minutes");
    await alertText(/Not saved\. Try again.*disk full/);
    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    await vi.waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(screen.getByRole("radio", { name: "English" })).not.toBeChecked();
  });

  it("reports settings that cannot be read", async () => {
    const services = createFakeServices();
    services.settings.get = () => Promise.reject(new Error("corrupt"));
    render(<Settings services={services} />);
    await vi.waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(3));
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Restart Weg");
  });

  it("does not pretend to save without storage", () => {
    render(<Settings />);
    expect(screen.getByText(/storage is not connected/)).toHaveAttribute("lang", "en");
    expect(button("Save provider")).toBeDisabled();
    expect(button("Save minutes")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "English" })).toBeDisabled();
    expect(keyField()).toBeDisabled();
  });
});

describe("Settings: offline mode", () => {
  const box = () => screen.getByRole("checkbox", { name: "Offline mode" });

  it("is saved when switched, and says what still works", async () => {
    const { services } = await setUp();
    await vi.waitFor(() => expect(box()).toBeEnabled());
    expect(box()).not.toBeChecked();
    expect(screen.getByText(/sends nothing to the AI provider or to LanguageTool/)).toBeInTheDocument();
    expect(screen.getByText(/no envía nada al proveedor de IA ni a LanguageTool/)).toBeInTheDocument();
    fireEvent.click(box());
    await vi.waitFor(async () => expect(await services.settings.get("offlineMode")).toBe(true));
    await vi.waitFor(() => expect(box()).toBeChecked());
    fireEvent.click(box());
    await vi.waitFor(async () => expect(await services.settings.get("offlineMode")).toBe(false));
  });

  it("stays as it was, with a message, when it cannot be saved", async () => {
    const { services } = await setUp();
    await vi.waitFor(() => expect(box()).toBeEnabled());
    services.settings.set = () => Promise.reject(new Error("disk full"));
    fireEvent.click(box());
    await alertText(/Not saved.*disk full/);
    expect(box()).not.toBeChecked();
  });

  it("shows as on when it cannot be read, and can be set again", async () => {
    const services = createFakeServices();
    const get = services.settings.get;
    services.settings.get = (key) => (key === "offlineMode" ? Promise.reject(new Error("damaged")) : get(key));
    render(<Settings services={services} />);
    await alertText(/could not be read, so nothing is sent/);
    expect(box()).toBeChecked();
    fireEvent.click(box());
    await vi.waitFor(async () => expect(await get("offlineMode")).toBe(false));
  });
});

describe("Settings: a key save that fails late", () => {
  /** Saves a key, leaves Settings, and only then lets the save fail. */
  async function leftBehind() {
    const world = await setUp({ address: GROQ });
    const slow = later<void>();
    const real = world.provider.saveKey;
    world.provider.saveKey = () => slow.promise;
    saveKey(KEY);
    world.unmount();
    render(<KeyNotSaved services={world.services} />);
    await act(async () => slow.reject(new Error("store is locked")));
    world.provider.saveKey = real;
    return world;
  }

  it("is said on the other screens and on Settings, until a key is saved", async () => {
    const { services } = await leftBehind();
    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("Your API key was not saved. Open Settings to try again.");
    expect(banner).toHaveTextContent("No se ha guardado tu clave de API.");
    cleanup();
    render(<Settings services={services} />);
    await alertText(/The key was not saved.*store is locked/);
    await vi.waitFor(() => expect(keyField()).toBeEnabled());
    saveKey(KEY);
    await vi.waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    cleanup();
    render(<KeyNotSaved services={services} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is said in the chosen language only", async () => {
    const world = await leftBehind();
    await world.services.settings.set("explanationLanguage", "es");
    cleanup();
    render(<KeyNotSaved services={world.services} />);
    await vi.waitFor(() => expect(screen.getByRole("alert")).not.toHaveTextContent("Your API key"));
  });

  it("does not speak when a newer key was saved meanwhile", async () => {
    const { provider } = await setUp({ address: GROQ });
    const slow = later<void>();
    const real = provider.saveKey;
    provider.saveKey = () => slow.promise;
    saveKey(KEY);
    provider.saveKey = real;
    saveKey(KEY);
    await announced(/Your key is saved|New key saved/);
    await act(async () => slow.reject(new Error("store is locked")));
    await settle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not speak when a newer key was saved after coming back to Settings", async () => {
    const { provider, services, unmount } = await setUp({ address: GROQ });
    const slow = later<void>();
    const real = provider.saveKey;
    provider.saveKey = () => slow.promise;
    saveKey(KEY);
    unmount();
    provider.saveKey = real;
    render(<Settings services={services} />);
    await vi.waitFor(() => expect(keyField()).toBeEnabled());
    saveKey(KEY);
    await announced(/Your key is saved|New key saved/);
    await act(async () => slow.reject(new Error("store is locked")));
    await settle();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the failed save of another address when a key is saved", async () => {
    const { provider } = await setUp({ address: GROQ });
    const slow = later<void>();
    const real = provider.saveKey;
    provider.saveKey = () => slow.promise;
    saveKey(KEY);
    provider.saveKey = real;
    // The answer about Groq comes after the learner has moved on.
    saveCustom(OTHER);
    await screen.findByText(OTHER);
    await act(async () => slow.reject(new Error("store is locked")));
    await alertText(/earlier provider was not saved/);
    await vi.waitFor(() => expect(keyField()).toBeEnabled());
    saveKey(KEY);
    await announced(/saved/);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(/earlier provider was not saved/);
  });
});

describe("Settings: a save that does not return", () => {
  const never = () => new Promise<never>(() => {});
  const limit = () => act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["the language", () => fireEvent.click(screen.getByRole("radio", { name: "Español" }))],
    ["the minutes", () => click("Save minutes")],
    ["offline mode", () => fireEvent.click(screen.getByRole("checkbox", { name: "Offline mode" }))],
  ])("says after the limit that %s was not saved", async (_name, press) => {
    const { services } = await setUp();
    services.settings.set = never;
    await settle();
    vi.useFakeTimers();
    press();
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether this was saved");
  });

  it("frees the provider form after the limit", async () => {
    const { provider } = await setUp();
    provider.setProvider = never;
    chooseCustom("https://ai.example.org/v1");
    vi.useFakeTimers();
    click("Save provider");
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether the provider was saved");
    expect(button("Save provider")).toBeEnabled();
  });

  it("says after the limit that a key was not saved or deleted", async () => {
    const { provider } = await setUp({ address: "https://api.groq.com/openai/v1", key: true });
    provider.saveKey = never;
    provider.deleteKey = never;
    vi.useFakeTimers();
    saveKey("gsk_new");
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether the key was saved");
    expect(screen.getByRole("alert")).toHaveTextContent("If you were replacing a key, paste the new one again");
    click("Delete key");
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether the key was deleted");
  });
});

describe("the notice for a key save that was given up on", () => {
  it("does not claim that the key was not saved", async () => {
    const services = createFakeServices();
    const { result } = renderHook(() => useKeyFailures(services.provider));
    act(() => result.current[1](() => ({ "https://ai.example.org/v1": { detail: "late", unsure: true } })));
    render(<KeyNotSaved services={services} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("does not know yet whether your API key was saved");
  });
});

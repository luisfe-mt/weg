import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AiFailureKind } from "@/ports/ai-gateway";
import { aiError, createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFakeProviderSettings } from "@/test/fakes/provider-settings";
import { createFakeServices } from "@/test/fakes/services";
import { Settings } from "./Settings";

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
const keyField = () => screen.getByLabelText<HTMLInputElement>("API key");
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saveKey = (value: string) => {
  type("API key", value);
  click("Save key");
};
const useCustom = (url: string) => {
  fireEvent.click(screen.getByRole("radio", { name: "Another OpenAI-compatible provider" }));
  type("Base URL", url);
  click("Save provider");
};
const alertText = (text: RegExp) => vi.waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(text));

describe("Settings: provider", () => {
  it("saves the Groq preset", async () => {
    const { provider } = await setUp();
    expect(screen.getByRole("radio", { name: "Groq (free)" })).toBeChecked();
    expect(keyField()).toBeDisabled();
    expect(screen.getByText("Save a provider first.")).toHaveAttribute("lang", "en");
    click("Save provider");
    expect(await screen.findByText("Provider saved.")).toBeInTheDocument();
    expect(await provider.getProvider()).toBe(GROQ);
    expect(keyField()).toBeEnabled();
    expect(screen.getByText(/Create a free key at console\.groq\.com/)).toBeInTheDocument();
  });

  it("saves a custom address and files the key under the spelling Rust stored", async () => {
    const { provider } = await setUp();
    const set = provider.setProvider;
    provider.setProvider = (url) => set(url.replace(/\/$/, ""));
    const save = vi.spyOn(provider, "saveKey");
    useCustom(`  ${OTHER}/  `);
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
    useCustom("http://ai.example.org");
    await alertText(/The provider was not saved\. Check the address/);
    expect(screen.getByRole("alert")).toHaveTextContent("Use an https:// address.");
    expect(screen.getByText(GROQ)).toBeInTheDocument();
  });

  it("says so when the saved provider cannot be read", async () => {
    const services = createFakeServices();
    services.provider.getProvider = () => Promise.reject(new Error("no config"));
    render(<Settings services={services} />);
    await alertText(/could not be read\. Restart Weg/);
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
    type("API key", KEY);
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
    type("API key", "pasted-for-groq");
    useCustom(OTHER);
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
    useCustom(OTHER);
    await screen.findByText(/No key saved for this address/);
    expect(screen.queryByRole("button", { name: "Delete old key" })).not.toBeInTheDocument();
  });
});

describe("Settings: checking the key", () => {
  it("sends one short sentence and says the key was accepted", async () => {
    const { ai } = await setUp({ address: GROQ, key: true, coach: [WORKS] });
    expect(ai.calls).toEqual([]);
    expect(screen.getByText(/sends one short test sentence/)).toBeInTheDocument();
    click("Check key");
    expect(await screen.findByText("The provider accepted the key.")).toBeInTheDocument();
    expect(ai.calls).toMatchObject([{ role: "coach", input: { text: "Ich lerne Deutsch." } }]);
  });

  it.each<[string, AiFailureKind, RegExp]>([
    ["no key", "no-key", /No key was found.*save it/],
    ["a wrong key", "http", /refused the request\. The key may be wrong: copy it again/],
    ["no connection", "network", /could not be reached\. Check your internet connection/],
    ["offline mode", "offline", /Offline mode is on.*Turn it off/],
    ["a rate limit", "rate-limited", /Wait a minute/],
    ["a blocked role", "role-blocked", /could not be checked/],
    ["a spent budget", "budget-exceeded", /could not be checked/],
  ])("says what to do with %s", async (_name, kind, message) => {
    await setUp({ address: GROQ, key: true, coach: [aiError(kind)] });
    click("Check key");
    await alertText(message);
    expect(screen.queryByText("The provider accepted the key.")).not.toBeInTheDocument();
  });

  it("counts an unusable answer as an accepted key", async () => {
    await setUp({ address: GROQ, key: true, coach: [aiError("invalid-output")] });
    click("Check key");
    expect(await screen.findByText("The provider accepted the key.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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
    expect(screen.getByText("Checking…")).toBeInTheDocument();
    expect(calls).toHaveBeenCalledOnce();
    click("Delete key");
    await screen.findByText(/No key saved/);
    answer();
    await new Promise((done) => setTimeout(done));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
  });
});

describe("Settings: language, minutes and disclosure", () => {
  it("discloses what is sent in both languages until one is chosen, then in that one", async () => {
    const { services } = await setUp();
    expect(screen.getByText(/text or audio of one task to the AI provider/)).toHaveAttribute("lang", "en");
    expect(screen.getByText(/Los textos que escribes.*LanguageTool/)).toHaveAttribute("lang", "es");
    expect(screen.getByText(/Texts you write are also sent to LanguageTool/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Español" }));
    await vi.waitFor(() => expect(screen.queryByText(/Texts you write/)).not.toBeInTheDocument());
    expect(screen.getByText(/Los textos que escribes/)).toBeInTheDocument();
    expect(await services.settings.get("explanationLanguage")).toBe("es");
  });

  it("shows the saved language and minutes", async () => {
    const services = createFakeServices();
    await services.settings.set("explanationLanguage", "en");
    await services.settings.set("dailyMinutes", 90);
    render(<Settings services={services} />);
    await vi.waitFor(() => expect(screen.getByRole("radio", { name: "English" })).toBeChecked());
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toHaveValue(90));
    expect(screen.queryByText(/Los textos/)).not.toBeInTheDocument();
  });

  it("starts at 75 minutes and saves 45 to 120", async () => {
    const { services } = await setUp();
    await vi.waitFor(() => expect(screen.getByLabelText("Daily minutes")).toHaveValue(75));
    expect(await services.settings.get("dailyMinutes")).toBeUndefined();
    for (const minutes of [45, 120]) {
      type("Daily minutes", String(minutes));
      click("Save minutes");
      expect(await screen.findByText("Saved.")).toBeInTheDocument();
      expect(await services.settings.get("dailyMinutes")).toBe(minutes);
    }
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
    await vi.waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Restart Weg");
  });

  it("does not pretend to save without storage", () => {
    render(<Settings />);
    expect(screen.getByRole("status")).toHaveTextContent("storage is not connected");
    expect(button("Save provider")).toBeDisabled();
    expect(button("Save minutes")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "English" })).toBeDisabled();
    expect(keyField()).toBeDisabled();
  });
});

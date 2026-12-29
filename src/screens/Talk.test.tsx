import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listSublevels } from "@/content/curriculum";
import type { GrammarMatch } from "@/ports/grammar-check";
import type { ActiveRecording } from "@/ports/speech";
import { createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { Talk } from "./Talk";
import { SAVE_LIMIT_MS } from "./session/record";
import { TEXT } from "./talk/messages";

const sublevel = listSublevels().find((s) => s.id === "A2.2")!;
const scenario = sublevel.talkScenarios[0]!;
// The partner's reply is the opening line again: it passes the level check by construction.
const REPLY = scenario.partnerOpening;
const HEARD = "Ich habe ein Termin.";
const ERROR = { wrong: "ein Termin", right: "einen Termin", tag: "case", hint: "Look at the article.", rule: "Accusative." };

afterEach(() => vi.restoreAllMocks());

function setup(script: Script = {}) {
  const speech = createFakeSpeech();
  const ai = createScriptedAiGateway({
    transcripts: [{ text: HEARD }],
    partner: [{ say: REPLY }],
    coach: [{ errors: [ERROR, { ...ERROR, wrong: "habe", right: "Habe", tag: "spelling" }] as never }],
    ...script,
  });
  const clock = createFixedClock();
  const services = { ...createFakeServices(), clock, speech, ai };
  const view = render(<Talk services={services} />);
  return { services, speech, ai, view };
}

async function start() {
  fireEvent.click(await screen.findByRole("button", { name: scenario.title.en }));
  fireEvent.click(screen.getByRole("button", { name: "Start conversation" }));
  await screen.findByRole("button", { name: "Start speaking" });
}

const press = async (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

async function say() {
  await press("Start speaking");
  await press("Stop");
}

const space = async (type: "keyDown" | "keyUp", target: Element = document.body) =>
  act(async () => void fireEvent[type](target, { key: " " }));

describe("Talk", () => {
  it("shows the card with situation, roles and goals", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: scenario.title.en }));
    expect(screen.getByText(scenario.situation.en)).toBeInTheDocument();
    expect(screen.getByText(scenario.partnerRole)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: scenario.goals[0]!.en })).not.toBeChecked();
  });

  it("says before the first recording where the audio goes", async () => {
    const { ai } = setup();
    await start();
    expect(screen.getByText(/sent to your AI provider.*stays on this computer/)).toBeInTheDocument();
    expect(ai.calls).toEqual([]);
    await say();
    await press("Send");
    expect(screen.queryByText(/sent to your AI provider/)).not.toBeInTheDocument();
  });

  it("shows the transcript before anything is sent, and Redo throws it away", async () => {
    const { ai } = setup({ transcripts: [{ text: HEARD }, { text: "Hallo." }] });
    await start();
    await say();
    expect(screen.getByText(HEARD)).toBeInTheDocument();
    expect(screen.getByText(/may have heard wrong/)).toBeInTheDocument();
    expect(ai.calls.map((c) => c.role)).toEqual(["transcribe"]);
    expect(screen.getByRole("button", { name: "Send" })).toHaveAccessibleDescription(HEARD);
    await press("Redo");
    expect(screen.queryByText(HEARD)).not.toBeInTheDocument();
  });

  it("sends, shows and speaks the reply, books the time, and gives no feedback unasked", async () => {
    const { ai, speech, services } = setup();
    await start();
    await say();
    services.clock.advance(20_000);
    await press("Send");
    expect(screen.getByRole("list", { name: "Turns" }).textContent?.split(REPLY)).toHaveLength(3);
    expect(screen.getByRole("log")).toHaveTextContent(REPLY);
    expect(speech.played.at(-1)).toEqual({ path: `tts/1/${REPLY}` });
    expect(ai.calls.map((c) => c.role)).toEqual(["transcribe", "partner"]);
    expect(await services.ledger.list()).toMatchObject([{ skill: "speaking", seconds: 20 }]);
  });

  it("gives hints first, then the fix and the replay, without spelling remarks", async () => {
    const { speech, services } = setup();
    await start();
    await say();
    await press("Send");
    await press("Show hints for this turn");
    expect(screen.getByText(ERROR.hint)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Corrections" })).toHaveTextContent("After word 2 of this turn: “Ich habe”.");
    expect(screen.queryByText("einen Termin")).not.toBeInTheDocument();
    expect(screen.queryByText("Habe")).not.toBeInTheDocument();
    await press("Show the fixes");
    expect(screen.getByText("einen Termin")).toBeInTheDocument();
    await press("Play your recording");
    expect(speech.played.at(-1)).toEqual({ path: "recordings/talk-1.webm" });
    expect(await services.errors.list()).toHaveLength(0);
  });

  it("records while Space is held, but not from a button", async () => {
    setup();
    await start();
    await space("keyDown", screen.getByRole("button", { name: "Finish conversation" }));
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    await space("keyDown");
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    await space("keyUp");
    expect(screen.getByText(HEARD)).toBeInTheDocument();
  });

  it("ends a held recording when the window loses the focus, but not a button-started one", async () => {
    setup({ transcripts: [{ text: HEARD }, { text: HEARD }] });
    await start();
    await space("keyDown");
    await act(async () => void fireEvent.blur(window));
    expect(screen.getByText(HEARD)).toBeInTheDocument();
    await press("Redo");
    await act(async () => void fireEvent.blur(window));
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    await press("Stop");
    expect(screen.getByText(HEARD)).toBeInTheDocument();
  });

  it("says that the app heard nothing", async () => {
    setup({ transcripts: [{ text: "  " }] });
    await start();
    await say();
    expect(screen.getByText(/heard nothing/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });

  it.each([
    ["NotAllowedError", /not allowed to use the microphone/],
    ["NotFoundError", /No microphone was found/],
  ])("explains %s", async (name, message) => {
    const { speech } = setup();
    speech.record = () => Promise.reject(Object.assign(new Error(), { name }));
    await start();
    await press("Start speaking");
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it("turns the microphone off when the screen is left, and when the window is hidden", async () => {
    const { speech, view } = setup();
    const cancel = vi.fn();
    speech.record = async () => ({ stop: async () => ({ path: "a" }), cancel, ended: new Promise(() => {}) });
    await start();
    await press("Start speaking");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/nothing was saved/)).toBeInTheDocument();
    await press("Start speaking");
    view.unmount();
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("says so when the microphone goes off by itself", async () => {
    const { speech } = setup();
    let end = () => {};
    const ended = new Promise<void>((resolve) => (end = resolve));
    speech.record = async () => ({ stop: async () => ({ path: "a" }), cancel: () => {}, ended });
    await start();
    await press("Start speaking");
    await act(async () => end());
    expect(screen.getByText(/went off by itself/)).toBeInTheDocument();
    expect(screen.getByText(HEARD)).toBeInTheDocument();
  });

  it("says why there is no transcript or reply without a key or network", async () => {
    const error = (kind: string) => Object.assign(new Error(), { kind });
    setup({ transcripts: [error("no-key"), { text: HEARD }], partner: [error("network")] });
    await start();
    await say();
    expect(screen.getByText(/No key is saved/)).toBeInTheDocument();
    await press("Try again");
    await press("Send");
    expect(screen.getByText(/cannot be reached/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask for the reply again" })).toBeInTheDocument();
  });

  it("does not offer a conversation in offline mode", async () => {
    const services = createFakeServices();
    await services.settings.set("offlineMode", true);
    render(<Talk services={services} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Offline mode is on");
    expect(screen.queryByRole("button", { name: scenario.title.en })).not.toBeInTheDocument();
  });

  const match = (categoryId: string, wrong: string, right: string): GrammarMatch => ({
    offset: HEARD.indexOf(wrong),
    length: wrong.length,
    message: "m",
    replacements: [right],
    ruleId: "R",
    categoryId,
  });

  async function hints(coach: (typeof ERROR)[], matches: GrammarMatch[]) {
    const made = setup({ coach: [{ errors: coach as never }] });
    made.services.grammarCheck = { check: async () => matches };
    await start();
    await say();
    await press("Send");
    await press("Show hints for this turn");
    await press("Show the fixes");
    return made;
  }

  it("says the corrected sentence when the fix is sure", async () => {
    const { speech } = await hints([ERROR], [match("GRAMMAR", "ein Termin", "einen Termin")]);
    await press("Hear it corrected");
    expect(speech.played.at(-1)).toEqual({ path: "tts/1/Ich habe einen Termin." });
  });

  it.each([
    ["the Coach's alone", [ERROR], []],
    ["LanguageTool's alone", [], [match("GRAMMAR", "ein Termin", "einem Termin")]],
  ])("does not say an unsure fix, %s", async (_name, coach, matches) => {
    await hints(coach, matches);
    expect(screen.getByRole("button", { name: "Play your recording" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Hear it corrected" })).not.toBeInTheDocument();
  });

  it("keeps an unknown word as unsure and drops what only the recogniser wrote", async () => {
    await hints([], [match("TYPOS", "habe", "hab"), match("CONFUSED_WORDS", "Termin", "Thermin")]);
    expect(screen.getByText(/app misheard you/)).toBeInTheDocument();
    expect(screen.getByText("unsure")).toBeInTheDocument();
    expect(screen.queryByText("Thermin")).not.toBeInTheDocument();
    expect(screen.queryByText(/Fix:/)).not.toBeInTheDocument();
    expect(screen.getByText("No fix is suggested.")).toBeInTheDocument();
  });

  it("gives a name from the scenario no hint place", async () => {
    const name = /\p{Lu}\p{L}+/u.exec(scenario.partnerRole)![0];
    const heard = `Hallo ${name}, ich habe gegeht.`;
    const at = (word: string): GrammarMatch => ({
      offset: heard.indexOf(word),
      length: word.length,
      message: "m",
      replacements: ["x"],
      ruleId: "R",
      categoryId: "TYPOS",
    });
    const { services } = setup({ transcripts: [{ text: heard }], coach: [{ errors: [] }] });
    services.grammarCheck = { check: async () => [at(name), at("gegeht")] };
    await start();
    await say();
    await press("Send");
    await press("Show hints for this turn");
    const items = within(screen.getByRole("list", { name: "Corrections" })).getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("gegeht");
  });

  it("disables both play buttons while the microphone is on, and says why", async () => {
    await hints([ERROR], [match("GRAMMAR", "ein Termin", "einen Termin")]);
    await press("Start speaking");
    expect(screen.getByRole("button", { name: "Play your recording" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Hear it corrected" })).toBeDisabled();
    expect(screen.getByText(/nothing can be played now/)).toBeInTheDocument();
  });

  /** A microphone that comes on when the test says so. */
  function slowMic(speech: ReturnType<typeof setup>["speech"], stop = async () => ({ path: "a" })) {
    const cancel = vi.fn();
    let on = () => {};
    speech.record = () =>
      new Promise<ActiveRecording>((resolve) => {
        on = () => resolve({ stop, cancel, ended: new Promise(() => {}) });
      });
    return { cancel, on: () => act(async () => on()) };
  }

  it("cancels a microphone that comes on after the screen was left", async () => {
    const { speech, view } = setup();
    const mic = slowMic(speech);
    await start();
    await press("Start speaking");
    view.unmount();
    await mic.on();
    expect(mic.cancel).toHaveBeenCalled();
  });

  it("ends a recording whose Space was let go before the microphone was on", async () => {
    const { speech } = setup();
    const mic = slowMic(speech);
    await start();
    await space("keyDown");
    await space("keyUp");
    await mic.on();
    expect(screen.getByText(HEARD)).toBeInTheDocument();
  });

  it("asks for the microphone once, however often it is started while coming on", async () => {
    const { speech } = setup();
    const record = vi.fn(() => new Promise<ActiveRecording>(() => {}));
    speech.record = record;
    await start();
    await space("keyDown");
    await space("keyDown");
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("does not say the microphone went off by itself after a normal Stop", async () => {
    setup();
    await start();
    await say();
    expect(screen.getByText(HEARD)).toBeInTheDocument();
    expect(screen.queryByText(/went off by itself/)).not.toBeInTheDocument();
  });

  it("plays nothing while the microphone is on", async () => {
    const { speech } = setup();
    let ready = () => {};
    speech.status = () => new Promise((resolve) => (ready = () => resolve({ state: "ready" })));
    await start();
    await press("Start speaking");
    await act(async () => ready());
    expect(speech.played).toEqual([]);
  });

  it("stops the sound when the microphone starts", async () => {
    const { speech } = setup();
    let playing: AbortSignal | undefined;
    speech.play = async (_clip, opts) => void (playing = opts?.signal);
    await start();
    expect(playing?.aborted).toBe(false);
    await press("Start speaking");
    expect(playing?.aborted).toBe(true);
  });

  it("says that a recording did not work when it cannot be saved", async () => {
    const { speech } = setup();
    speech.record = async () => ({
      stop: () => Promise.reject(new Error("disk")),
      cancel: () => {},
      ended: new Promise(() => {}),
    });
    await start();
    await say();
    expect(screen.getByText(/recording did not work/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start speaking" })).toBeInTheDocument();
  });

  it("switches the microphone off when the conversation is finished", async () => {
    const { speech } = setup();
    const mic = slowMic(speech);
    await start();
    await press("Start speaking");
    await mic.on();
    await press("Finish conversation");
    expect(mic.cancel).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  it("drops a reply that arrives after the conversation was finished", async () => {
    const { speech, ai } = setup();
    let answer = () => {};
    const complete = ai.complete.bind(ai);
    ai.complete = (async (...args: Parameters<typeof complete>) => {
      await new Promise<void>((resolve) => (answer = resolve));
      return complete(...args);
    }) as typeof complete;
    await start();
    await say();
    await press("Send");
    const before = speech.played.length;
    await press("Finish conversation");
    await act(async () => answer());
    expect(screen.getAllByRole("listitem").filter((li) => li.textContent?.startsWith("Partner"))).toHaveLength(1);
    expect(speech.played).toHaveLength(before);
  });

  it("caps the time booked at 3 minutes and says when it cannot be saved", async () => {
    const first = setup();
    await start();
    await say();
    first.services.clock.advance(600_000);
    await press("Send");
    expect(await first.services.ledger.list()).toMatchObject([{ seconds: 180 }]);
    first.view.unmount();

    const second = setup();
    second.services.ledger.append = () => Promise.reject(new Error("full"));
    await start();
    await say();
    second.services.clock.advance(1000);
    await press("Send");
    expect(screen.getByText(/speaking time could not be saved/)).toBeInTheDocument();
  });

  it("asks the Coach again after a failure", async () => {
    setup({ coach: [Object.assign(new Error(), { kind: "rate-limited" }), { errors: [ERROR] as never }] });
    await start();
    await say();
    await press("Send");
    await press("Show hints for this turn");
    expect(screen.getByText(/limiting requests/)).toBeInTheDocument();
    await press("Check again");
    expect(screen.getByText(ERROR.hint)).toBeInTheDocument();
    expect(screen.queryByText(/limiting requests/)).not.toBeInTheDocument();
  });

  it("asks for the reply again", async () => {
    setup({ partner: [Object.assign(new Error(), { kind: "network" }), { say: REPLY }] });
    await start();
    await say();
    await press("Send");
    await press("Ask for the reply again");
    expect(screen.queryByText(/cannot be reached/)).not.toBeInTheDocument();
    expect(screen.getByRole("log")).toHaveTextContent(REPLY);
  });

  it("goes on without a voice, and says when playback fails", async () => {
    const silent = setup();
    silent.speech.status = async () => ({ state: "no-voice", help: { en: "Add a voice.", es: "Añade una voz." } });
    await start();
    expect(screen.getByText("Add a voice.")).toBeInTheDocument();
    expect(screen.getByRole("log")).toHaveTextContent(REPLY);
    silent.view.unmount();

    const broken = setup();
    broken.speech.play = () => Promise.reject(new Error("no output"));
    await start();
    expect(await screen.findByText(/sound could not be played/)).toBeInTheDocument();
  });
});

describe("Talk: a save that does not return", () => {
  const never = () => new Promise<never>(() => {});
  const limit = () => act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS));
  afterEach(() => vi.useRealTimers());

  it("says after the limit that the speaking time was not saved", async () => {
    const { services } = setup();
    services.ledger.append = never;
    await start();
    await say();
    services.clock.advance(1000);
    vi.useFakeTimers();
    await press("Send");
    await limit();
    expect(screen.getByText(/speaking time could not be saved/)).toBeInTheDocument();
  });

  it("frees the hints after the limit when the errors are not saved", async () => {
    const { services } = setup();
    const add = vi.fn(never);
    services.errors.add = add;
    // An error is logged only when LanguageTool proposes the same fix.
    const found = { offset: HEARD.indexOf("ein Termin"), length: "ein Termin".length, message: "m" };
    services.grammarCheck = {
      check: async () => [{ ...found, replacements: ["einen Termin"], ruleId: "R", categoryId: "GRAMMAR" }],
    };
    await start();
    await say();
    await press("Send");
    vi.useFakeTimers();
    await press("Show hints for this turn");
    await vi.waitFor(() => expect(add).toHaveBeenCalled());
    await limit();
    expect(screen.getByText(TEXT.errorsNotSaved.en)).toBeInTheDocument();
  });
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listSublevels } from "@/content/curriculum";
import { createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { Talk } from "./Talk";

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

  it("shows the transcript before anything is sent, and Redo throws it away", async () => {
    const { ai } = setup({ transcripts: [{ text: HEARD }, { text: "Hallo." }] });
    await start();
    await say();
    expect(screen.getByText(HEARD)).toBeInTheDocument();
    expect(screen.getByText(/may have heard wrong/)).toBeInTheDocument();
    expect(ai.calls.map((c) => c.role)).toEqual(["transcribe"]);
    await press("Redo");
    expect(screen.queryByText(HEARD)).not.toBeInTheDocument();
  });

  it("sends, shows and speaks the reply, books the time, and gives no feedback unasked", async () => {
    const { ai, speech, services } = setup();
    await start();
    await say();
    services.clock.advance(20_000);
    await press("Send");
    expect(screen.getAllByText(REPLY)).toHaveLength(2);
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
    expect(screen.queryByText("einen Termin")).not.toBeInTheDocument();
    expect(screen.queryByText("Habe")).not.toBeInTheDocument();
    await press("Show the fixes");
    expect(screen.getByText("einen Termin")).toBeInTheDocument();
    await press("Play your recording");
    expect(speech.played.at(-1)).toEqual({ path: "recordings/talk-1.webm" });
    await press("Hear it corrected");
    expect(speech.played.at(-1)).toEqual({ path: "tts/1/Ich habe einen Termin." });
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
});

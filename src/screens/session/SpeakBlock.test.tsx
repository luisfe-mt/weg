import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import { shadowLines } from "@/engine/reading";
import { createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { MAX_SECONDS } from "./speak/Retell";
import { SpeakBlock } from "./SpeakBlock";
import type { Services } from "./types";

const sublevel = getSublevel("A2.2");
const scenario = sublevel.talkScenarios[0]!;
const TEXT = "Ana wohnt in Köln. Sie studiert dort.";
const LINES = shadowLines(TEXT);

const settle = () => act(async () => {});
const click = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await settle();
};
const queryButton = (name: string | RegExp) => screen.queryByRole("button", { name });
const enter = async () => {
  fireEvent.keyDown(document.body, { key: "Enter" });
  await settle();
};

afterEach(() => vi.useRealTimers());

interface Options {
  script?: Script;
  offline?: boolean;
  /** Days before today that had a conversation. */
  talked?: number[];
  /** Whether today has a stored reading text. */
  text?: boolean;
  speech?: ReturnType<typeof createFakeSpeech>;
}

async function show({ script, offline = false, talked = [], text = true, speech = createFakeSpeech() }: Options = {}) {
  const ai = createScriptedAiGateway(script);
  const services: Services = { ...createFakeServices(), speech, ai };
  await services.settings.set("offlineMode", offline);
  for (const ago of talked) {
    const at = new Date(services.clock.now().getTime() - ago * 86_400_000).toISOString();
    await services.attempts.save({ at, sublevelId: "A2.2", kind: "speaking", taskId: "x", response: "Ja.", feedback: null });
  }
  if (text) {
    await services.texts.save({
      sublevelId: "A2.2",
      themeId: "theme",
      grammarPointId: "g",
      title: "Ana",
      text: TEXT,
      coverage: 1,
      model: "fake-model",
      promptVersion: "1",
      createdAt: services.clock.now().toISOString(),
    });
  }
  const onDone = vi.fn();
  const block = (paused: boolean) => (
    <SpeakBlock
      block={{ kind: "speak", minutes: 15, done: false }}
      plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
      sublevel={sublevel}
      l1="en"
      services={services}
      paused={paused}
      secondsDone={0}
      onDone={onDone}
      lines={LINES}
    />
  );
  const view = render(block(false));
  await settle();
  return { ...view, services, ai, speech, onDone, setPaused: (paused: boolean) => view.rerender(block(paused)) };
}

async function shadow() {
  for (let i = 0; i < LINES.length; i++) await enter();
}

async function retell() {
  await click("Start retelling");
  await click("Stop");
}

describe("SpeakBlock", () => {
  it("ends after shadowing on a day with no text and no conversation due", async () => {
    const { onDone } = await show({ text: false, talked: [1, 2, 3] });
    await shadow();
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it("has a retell but no conversation when 3 were held this week", async () => {
    const { onDone } = await show({ talked: [1, 2, 3] });
    expect(screen.getByRole("button", { name: "Next line (Enter)" })).toBeInTheDocument();
    await enter();
    await click("Finish shadowing (Enter)");
    expect(screen.getByRole("heading", { name: "Retell the text" })).toHaveFocus();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it("shows the transcript first, saves it once confirmed, and asks the Coach only then", async () => {
    const script = { transcripts: [{ text: "Ana wohnt in Köln.", confidence: "sure" as const }], coach: [{ errors: [] }] };
    const { services, ai, onDone } = await show({ script, talked: [1, 2, 3] });
    await shadow();
    await retell();
    expect(screen.getByText("Ana wohnt in Köln.")).toBeInTheDocument();
    expect(screen.getByText(/under 60 seconds/)).toBeInTheDocument();
    expect(queryButton("Ask the Coach")).not.toBeInTheDocument();
    expect((await services.attempts.list({ kind: "retell" })).length).toBe(0);
    await click("Use this");
    expect(await services.attempts.list({ kind: "retell" })).toMatchObject([
      { response: "Ana wohnt in Köln.", audioPath: "recordings/retell-1.webm", feedback: null },
    ]);
    expect(ai.calls.map((c) => c.role)).toEqual(["transcribe"]);
    await click("Ask the Coach");
    expect(ai.calls.map((c) => c.role)).toEqual(["transcribe", "coach"]);
    expect(document.body.textContent).not.toMatch(/score|\d ?%/i);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines, 1 retell");
  });

  it("stops the retell microphone by itself at 90 seconds", async () => {
    const script = { transcripts: [{ text: "Ana.", confidence: "unsure" as const }] };
    await show({ script, talked: [1, 2, 3] });
    await shadow();
    vi.useFakeTimers();
    await click("Start retelling");
    await act(async () => void (await vi.advanceTimersByTimeAsync((MAX_SECONDS - 1) * 1000)));
    expect(screen.getByText("89 seconds")).toBeInTheDocument();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(queryButton("Stop")).not.toBeInTheDocument();
    expect(screen.getByText("Ana.")).toBeInTheDocument();
    expect(screen.getByText(/not sure what it heard/)).toBeInTheDocument();
    expect(screen.queryByText(/under 60 seconds/)).not.toBeInTheDocument();
  });

  it("has a conversation on a conversation day, and saves a turn that was answered", async () => {
    const script = { transcripts: [{ text: "Hallo." }], partner: [{ say: scenario.partnerOpening }] };
    const { services, onDone } = await show({ script, text: false });
    await shadow();
    expect(screen.getByRole("heading", { name: "Conversation" })).toHaveFocus();
    await click(scenario.title.en);
    await click("Start conversation");
    await click("Start speaking");
    await click("Stop");
    expect(await services.attempts.list({ kind: "speaking" })).toEqual([]);
    await click("Send");
    expect(await services.attempts.list({ kind: "speaking" })).toMatchObject([
      { taskId: scenario.id, response: "Hallo.", audioPath: "recordings/talk-1.webm" },
    ]);
    // The session books the time of the block, so the conversation does not book it again.
    expect(await services.ledger.list()).toEqual([]);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines, conversation");
  });

  it("uses up no conversation day when the partner does not answer", async () => {
    const script = { transcripts: [{ text: "Hallo." }], partner: [new Error("down")] };
    const { services } = await show({ script, text: false });
    await shadow();
    await click(scenario.title.en);
    await click("Start conversation");
    await click("Start speaking");
    await click("Stop");
    await click("Send");
    expect(await services.attempts.list({ kind: "speaking" })).toEqual([]);
  });

  it("keeps the microphone off and deaf to Space while paused", async () => {
    const speech = createFakeSpeech();
    const record = vi.spyOn(speech, "record");
    const { setPaused } = await show({ speech, text: false });
    await shadow();
    await click(scenario.title.en);
    await click("Start conversation");
    await click("Start speaking");
    setPaused(true);
    await settle();
    expect(screen.getByText(/nothing was saved/)).toBeInTheDocument();
    record.mockClear();
    fireEvent.keyDown(document.body, { key: " " });
    await settle();
    expect(record).not.toHaveBeenCalled();
  });

  it("on an offline day has no conversation and says so, and the retell says it was not sent", async () => {
    const script = { transcripts: [Object.assign(new Error("off"), { kind: "offline" })] };
    const { onDone } = await show({ script, offline: true });
    expect(screen.getByText(/there is no conversation today/)).toBeInTheDocument();
    await shadow();
    await retell();
    expect(screen.getByText(/Offline mode is on, so your recording was not sent/)).toBeInTheDocument();
    expect(screen.getByText(/there is no conversation today/)).toBeInTheDocument();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it("finishes from the last line on an offline day without a text", async () => {
    const { onDone } = await show({ offline: true, text: false });
    expect(screen.getByText(/there is no conversation today/)).toBeInTheDocument();
    await enter();
    await click("Finish block (Enter)");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it("can be worked through without a microphone", async () => {
    const speech = createFakeSpeech();
    speech.record = () => Promise.reject(Object.assign(new Error("none"), { name: "NotFoundError" }));
    const { onDone } = await show({ speech });
    await shadow();
    await click("Start retelling");
    expect(screen.getByText(/No microphone was found/)).toBeInTheDocument();
    await click("Go to the conversation");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });
});

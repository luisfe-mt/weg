import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import { shadowLines } from "@/engine/reading";
import { createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { Session } from "../Session";
import { SAVE_LIMIT_MS, settled } from "./record";
import { MAX_SECONDS } from "./speak/Retell";
import { SpeakBlock } from "./SpeakBlock";
import type { Lesson, Services } from "./types";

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
  lines?: string[];
  secondsDone?: number;
  /** Stored before the block is shown. */
  before?(services: Services): Promise<unknown>;
}

async function show({ script, offline = false, talked = [], text = true, speech = createFakeSpeech(), lines = LINES, secondsDone = 0, before }: Options = {}) {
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
  await before?.(services);
  const onDone = vi.fn();
  const onSpoke = vi.fn();
  const block = (paused: boolean) => (
    <SpeakBlock
      block={{ kind: "speak", minutes: 15, done: false }}
      plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
      sublevel={sublevel}
      l1="en"
      services={services}
      paused={paused}
      secondsDone={secondsDone}
      onDone={onDone}
      onSpoke={onSpoke}
      lines={lines}
    />
  );
  const view = render(block(false));
  await settle();
  return { ...view, services, ai, speech, onDone, onSpoke, setPaused: (paused: boolean) => view.rerender(block(paused)) };
}

async function shadow() {
  for (let i = 0; i < LINES.length; i++) await enter();
}

async function retell() {
  await click("Start retelling");
  await click("Stop");
}

const HEARD = { text: "Ana wohnt in Köln.", confidence: "sure" as const };

async function toTalk() {
  await click(scenario.title.en);
  await click("Start conversation");
  await click("Start speaking");
  await click("Stop");
}

describe("SpeakBlock, follow-ups of #252", () => {
  it("asks before a transcript that was not used is left behind", async () => {
    const { onDone } = await show({ script: { transcripts: [HEARD] }, talked: [1, 2, 3] });
    await shadow();
    await retell();
    await click("Finish block");
    expect(screen.getByRole("alert")).toHaveTextContent("Your summary is not saved");
    expect(onDone).not.toHaveBeenCalled();
    await click("Keep my summary");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use this" })).toBeInTheDocument();
    await click("Finish block");
    await click("Discard and go on");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it("counts a retell only once it is saved, and offers to save again", async () => {
    const { services, onDone } = await show({ script: { transcripts: [HEARD] }, talked: [1, 2, 3] });
    const { save } = services.attempts;
    services.attempts.save = () => Promise.reject(new Error("disk full"));
    await shadow();
    await retell();
    await click("Use this");
    expect(screen.getByText("Your summary could not be saved.")).toBeInTheDocument();
    await click("Finish block");
    expect(screen.getByRole("alert")).toHaveTextContent("Your summary is not saved");
    await click("Keep my summary");
    services.attempts.save = save;
    await click("Save again");
    expect(screen.queryByText("Your summary could not be saved.")).not.toBeInTheDocument();
    expect(await services.attempts.list({ kind: "retell" })).toHaveLength(1);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines, 1 retell");
  });

  it("does not claim that a save which timed out has failed", async () => {
    const { services } = await show({ script: { transcripts: [HEARD] }, talked: [1, 2, 3] });
    services.attempts.save = () => new Promise(() => {});
    await shadow();
    await retell();
    vi.useFakeTimers();
    await click("Use this");
    await act(async () => void (await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS)));
    expect(screen.getByText(/does not know yet whether your summary was saved/)).toBeInTheDocument();
    expect(screen.queryByText("Your summary could not be saved.")).not.toBeInTheDocument();
  });

  it("without lines says that the button leads to the conversation, and reports the speaking", async () => {
    const script = { transcripts: [{ text: "Hallo." }], partner: [{ say: scenario.partnerOpening }] };
    const { onSpoke } = await show({ script, text: false, lines: [] });
    expect(queryButton("Finish block")).not.toBeInTheDocument();
    await click("Go to the conversation");
    await toTalk();
    expect(onSpoke).not.toHaveBeenCalled();
    await click("Send");
    expect(onSpoke).toHaveBeenCalled();
  });

  it("has one button that says finish on a conversation day", async () => {
    await show({ text: false });
    await shadow();
    await click(scenario.title.en);
    await click("Start conversation");
    expect(screen.getAllByRole("button", { name: /finish/i })).toHaveLength(1);
    expect(queryButton("End role-play")).toBeInTheDocument();
  });

  const earlier = async (services: Services) => {
    const at = services.clock.now().toISOString();
    const [text] = await services.texts.list({ sublevelId: "A2.2" });
    const base = { at, sublevelId: "A2.2", response: "Ja.", feedback: null };
    await services.attempts.save({ ...base, kind: "retell", taskId: text!.id, audioPath: "r.webm" });
    await services.attempts.save({ ...base, kind: "speaking", taskId: scenario.id, audioPath: "t.webm" });
  };

  it.each([
    [60, "2 lines, 1 retell, conversation"],
    [0, "2 lines"],
  ])("names what was done before leaving, with %i seconds done", async (secondsDone, line) => {
    const { onDone } = await show({ secondsDone, before: earlier });
    await shadow();
    await click("Go to the conversation");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith(line);
  });

  it("does not take the typed summary of the reading block for a retell", async () => {
    const typed = async (services: Services) => {
      const [text] = await services.texts.list({ sublevelId: "A2.2" });
      const at = services.clock.now().toISOString();
      await services.attempts.save({ at, sublevelId: "A2.2", kind: "retell", taskId: text!.id, response: "Ja.", feedback: null });
    };
    const { onDone } = await show({ secondsDone: 60, before: typed, talked: [1, 2, 3] });
    await shadow();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("2 lines");
  });

  it.each(["End role-play", "Finish block"])("keeps the turn when %s is pressed while the partner answers", async (name) => {
    const { services, ai } = await show({ script: { transcripts: [{ text: "Hallo." }] }, text: false });
    ai.complete = () => new Promise(() => {});
    await shadow();
    await toTalk();
    await click("Send");
    await click(name);
    expect(await services.attempts.list({ kind: "speaking" })).toMatchObject([{ response: "Hallo." }]);
  });

  it.each(["Pause", "hiding the window"])("switches the retell microphone off on %s and saves nothing", async (how) => {
    const speech = createFakeSpeech();
    const cancel = vi.fn();
    const { record } = speech;
    speech.record = async (kind) => ({ ...(await record(kind)), cancel });
    const { setPaused, ai } = await show({ speech, talked: [1, 2, 3] });
    await shadow();
    await click("Start retelling");
    if (how === "Pause") setPaused(true);
    else {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
    }
    await settle();
    expect(cancel).toHaveBeenCalled();
    expect(screen.getByText(/nothing was saved/)).toBeInTheDocument();
    expect(queryButton("Stop")).not.toBeInTheDocument();
    expect(ai.calls).toEqual([]);
    vi.restoreAllMocks();
  });
});

describe("speaking time on a day without lines", () => {
  it("is booked once the learner has sent a turn", async () => {
    const script = { transcripts: [{ text: "Hallo." }], partner: [{ say: scenario.partnerOpening }] };
    const clock = createFixedClock();
    const services: Services = {
      ...createFakeServices(),
      clock,
      speech: createFakeSpeech(),
      ai: createScriptedAiGateway(script),
    };
    const [grammar] = sublevel.grammar;
    const lesson: Lesson = {
      plan: { day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [{ kind: "speak", minutes: 15, done: false }] },
      sublevel,
      grammar: { ...grammar!, examples: [] },
      earlierGrammar: [],
      seed: 1,
      l1: "en",
      shadowLines: [],
    };
    render(<Session lesson={lesson} services={services} onExit={vi.fn()} />);
    await settle();
    await click("Go to the conversation");
    await toTalk();
    await click("Send");
    clock.advance(60_000);
    await click("Finish block");
    await settled(services);
    expect((await services.ledger.list()).map((e) => [e.skill, e.seconds])).toEqual([["speaking", 60]]);
  });
});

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

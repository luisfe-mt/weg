import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import type { L1 } from "@/ports/ai-gateway";
import type { VoiceStatus } from "@/ports/speech";
import { aiError, createScriptedAiGateway, type ScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech, type FakeSpeech } from "@/test/fakes/speech";
import { Session } from "../Session";
import { ShadowBlock } from "./ShadowBlock";
import type { Lesson } from "./types";

const sublevel = getSublevel("A2.2");
const LINES = [
  "Ich komme aus Peru.",
  "Ich studiere in Köln.",
  "Die Stadt ist groß.",
  "Am Morgen fahre ich Rad.",
  "Das macht mir Spaß.",
];
const HELP = { en: "Add a German voice in Settings.", es: "Agrega una voz en alemán en Configuración." };

/** Lets the fake's promises settle. */
const settle = () => act(async () => {});

interface Options {
  speech?: FakeSpeech;
  ai?: ScriptedAiGateway;
  lines?: string[];
  l1?: L1;
  fromExamples?: boolean;
}

async function show({ speech = createFakeSpeech(), ai, lines = LINES, l1 = "en", fromExamples }: Options = {}) {
  const onDone = vi.fn();
  const services = { ...createFakeServices(), speech, ...(ai && { ai }) };
  const block = (paused: boolean) => (
    <ShadowBlock
      block={{ kind: "speak", minutes: 10, done: false }}
      plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
      sublevel={sublevel}
      l1={l1}
      services={services}
      paused={paused}
      secondsDone={0}
      onDone={onDone}
      lines={lines}
      fromExamples={fromExamples}
    />
  );
  const view = render(block(false));
  await settle();
  return { ...view, onDone, speech, setPaused: (paused: boolean) => view.rerender(block(paused)) };
}

/** A voice whose sound goes on until it is aborted, or ended by the test. */
function lastingSpeech() {
  const speech = createFakeSpeech();
  const sounds: { path: string; signal: AbortSignal; abortedAtStart: boolean; end(): void }[] = [];
  speech.play = (clip, opts) =>
    new Promise<void>((resolve) => {
      const signal = opts!.signal!;
      sounds.push({ path: clip.path, signal, abortedAtStart: signal.aborted, end: resolve });
      signal.addEventListener("abort", () => resolve());
    });
  return { speech, sounds };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const queryButton = (name: string | RegExp) => screen.queryByRole("button", { name });
const click = async (name: string | RegExp) => {
  fireEvent.click(button(name));
  await settle();
};
/** A key pressed where the focus is. False when the default action was prevented. */
async function press(key: string, extra: Partial<KeyboardEventInit> = {}) {
  const notPrevented = fireEvent.keyDown(document.activeElement ?? document.body, { key, ...extra });
  await settle();
  return notPrevented;
}
const notice = () => screen.getByRole("status").textContent;
const paths = (speech: FakeSpeech) => speech.played.map((clip) => clip.path);
const line = (i: number) => screen.getByText(LINES[i]!);

describe("ShadowBlock with a voice", () => {
  it("shows the first line large, in German, with the focus, and plays nothing yet", async () => {
    const { speech } = await show();
    expect(line(0)).toHaveClass("text-4xl");
    expect(line(0)).toHaveAttribute("lang", "de");
    expect(line(0)).toHaveFocus();
    expect(screen.getByText("Line 1 of 5")).toBeInTheDocument();
    expect(screen.queryByText(LINES[1]!)).not.toBeInTheDocument();
    expect(speech.played).toEqual([]);
  });

  it.each([
    ["en", "Today's lines are example sentences from your lessons."],
    ["es", "Las frases de hoy son ejemplos de tus lecciones."],
  ] as const)("says in %s that the lines are examples, only when they are", async (l1, sentence) => {
    const { unmount } = await show({ l1, fromExamples: true });
    expect(screen.getByText(sentence)).toBeInTheDocument();
    unmount();
    await show({ l1 });
    expect(screen.queryByText(sentence)).not.toBeInTheDocument();
  });

  it.each(["en", "es"] as const)("says in %s what to do and where a recording goes", async (l1) => {
    await show({ l1 });
    expect(screen.getByRole("status")).toHaveAttribute("lang", l1);
    expect(notice()).toMatch(l1 === "en" ? /do not have to.*sent to your AI provider/ : /no es obligatorio.*proveedor de IA/);
  });

  it("plays the line with Space and slower with R, and with the buttons", async () => {
    const { speech } = await show();
    expect(await press(" ")).toBe(false);
    await press("r");
    await press("R");
    await click("Listen (Space)");
    await click("Slower (R)");
    const normal = `tts/1/${LINES[0]}`;
    const slow = `tts/0.8/${LINES[0]}`;
    expect(paths(speech)).toEqual([normal, slow, slow, normal, slow]);
  });

  it("goes to the next line with Enter or the button, moving the focus, and ends with the count", async () => {
    const { speech, onDone } = await show();
    const first = line(0);
    await press("Enter");
    expect(line(1)).toHaveFocus();
    // A new element, so a screen reader reads it.
    expect(line(1)).not.toBe(first);
    await press(" ");
    expect(paths(speech)).toEqual([`tts/1/${LINES[1]}`]);
    await click("Next line (Enter)");
    expect(line(2)).toHaveFocus();
    await press("Enter");
    await press("Enter");
    expect(screen.getByText("Line 5 of 5")).toBeInTheDocument();
    expect(queryButton("Next line (Enter)")).not.toBeInTheDocument();
    expect(button("Finish block (Enter)")).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    await press("Enter");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("5 lines");
  });

  it('says "1 line" for one', async () => {
    const { onDone } = await show({ lines: LINES.slice(0, 1) });
    await press("Enter");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("1 line");
  });

  it("leaves Space and Enter to a button that has the focus, but still takes R", async () => {
    const { speech, onDone } = await show();
    button("Slower (R)").focus();
    // Not prevented, so the browser presses the button.
    expect(await press(" ")).toBe(true);
    expect(await press("Enter")).toBe(true);
    expect(screen.getByText("Line 1 of 5")).toBeInTheDocument();
    expect(speech.played).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
    await press("r");
    expect(paths(speech)).toEqual([`tts/0.8/${LINES[0]}`]);
  });

  it("works when nothing has the focus", async () => {
    const { speech } = await show();
    (document.activeElement as HTMLElement).blur();
    await press(" ");
    expect(speech.played).toHaveLength(1);
  });

  it("does nothing more while a key is held down", async () => {
    const { speech } = await show();
    expect(await press("Enter", { repeat: true })).toBe(false);
    await press(" ", { repeat: true });
    await press("r", { repeat: true });
    expect(screen.getByText("Line 1 of 5")).toBeInTheDocument();
    expect(speech.played).toEqual([]);
    for (const name of ["Listen (Space)", "Slower (R)", "Next line (Enter)"]) {
      expect(fireEvent.keyDown(button(name), { key: "Enter", repeat: true })).toBe(false);
    }
  });

  it.each(["input", "textarea", "select"])("leaves R and S alone in a %s", async (tag) => {
    const speech = createFakeSpeech();
    const record = vi.spyOn(speech, "record");
    await show({ speech });
    const field = document.body.appendChild(document.createElement(tag));
    field.focus();
    expect(await press("r")).toBe(true);
    expect(await press("s")).toBe(true);
    expect(speech.played).toEqual([]);
    expect(record).not.toHaveBeenCalled();
    field.remove();
  });

  it("leaves shortcuts such as Ctrl+R alone", async () => {
    const { speech } = await show();
    for (const modifier of ["ctrlKey", "altKey", "metaKey"]) {
      expect(await press("r", { [modifier]: true })).toBe(true);
    }
    expect(speech.played).toEqual([]);
  });

  it("keeps the focus on the line when a button is clicked with the mouse", async () => {
    await show();
    for (const name of ["Listen (Space)", "Slower (R)", "Next line (Enter)"]) {
      expect(fireEvent.mouseDown(button(name))).toBe(false);
    }
  });

  it("shows markup in a line as plain text", async () => {
    const { container } = await show({ lines: ["<img src=x> Hallo."] });
    expect(screen.getByText("<img src=x> Hallo.")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("ShadowBlock, one sound at a time", () => {
  async function playing() {
    const { speech, sounds } = lastingSpeech();
    const view = await show({ speech });
    await press(" ");
    expect(sounds[0]!.signal.aborted).toBe(false);
    return { ...view, sounds };
  }

  it("stops the first sound when the line is played again", async () => {
    const { sounds } = await playing();
    await press("r");
    expect(sounds.map((s) => s.signal.aborted)).toEqual([true, false]);
  });

  it("stops at the next line", async () => {
    const { sounds } = await playing();
    await press("Enter");
    expect(sounds[0]!.signal.aborted).toBe(true);
  });

  it("stops when the block finishes", async () => {
    const { speech, sounds } = lastingSpeech();
    await show({ speech, lines: LINES.slice(0, 1) });
    await press(" ");
    await press("Enter");
    expect(sounds[0]!.signal.aborted).toBe(true);
  });

  it("stops on Pause and takes no keys while paused", async () => {
    const { sounds, setPaused, onDone } = await playing();
    setPaused(true);
    expect(sounds[0]!.signal.aborted).toBe(true);
    await press(" ");
    await press("r");
    await press("Enter");
    expect(sounds).toHaveLength(1);
    expect(screen.getByText("Line 1 of 5")).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("stops when the block is left", async () => {
    const { sounds, unmount } = await playing();
    unmount();
    expect(sounds[0]!.signal.aborted).toBe(true);
  });

  it.each(["the next line", "Pause", "leaving"])("never plays a sound that %s overtook", async (how) => {
    const speech = createFakeSpeech();
    let made = () => {};
    speech.synthesize = () => new Promise((resolve) => (made = () => resolve({ path: "late" })));
    const play = vi.spyOn(speech, "play");
    const view = await show({ speech });
    await press(" ");
    if (how === "the next line") await press("Enter");
    else if (how === "Pause") view.setPaused(true);
    else view.unmount();
    made();
    await settle();
    expect(play).not.toHaveBeenCalled();
  });

  it("says nothing about a sound that failed after it was overtaken", async () => {
    const speech = createFakeSpeech();
    let fail = () => {};
    speech.synthesize = () => new Promise((_, reject) => (fail = () => reject(new Error("too late"))));
    await show({ speech });
    await press(" ");
    await press("Enter");
    fail();
    await settle();
    expect(notice()).not.toMatch(/could not play/);
  });

  it("asks for the sound again when the voice has dropped the one it made", async () => {
    const speech = createFakeSpeech();
    const { play, synthesize } = speech;
    // Like the Windows voice: a sound that is no longer kept in memory is refused.
    const kept = new Set<string>();
    speech.synthesize = async (text, speed) => {
      const clip = await synthesize(text, speed);
      kept.add(clip.path);
      return clip;
    };
    speech.play = (clip, opts) =>
      kept.has(clip.path) ? play(clip, opts) : Promise.reject(new Error("This sound can no longer be played"));
    await show({ speech });
    await press(" ");
    kept.clear();
    await press(" ");
    expect(speech.played).toHaveLength(2);
    expect(notice()).not.toMatch(/could not play/);
  });

  it("announces nothing while a line plays", async () => {
    const { speech, sounds } = lastingSpeech();
    await show({ speech });
    const before = notice();
    await press(" ");
    expect(notice()).toBe(before);
    await act(async () => sounds[0]!.end());
    expect(notice()).toBe(before);
    expect(sounds[0]!.abortedAtStart).toBe(false);
  });
});

/** No buttons or keys for audio, but the lines can be read through to the end. */
async function expectTextOnly(speech: FakeSpeech, onDone: ReturnType<typeof vi.fn>) {
  expect(queryButton(/Listen/)).not.toBeInTheDocument();
  expect(queryButton(/Slower/)).not.toBeInTheDocument();
  expect(line(0)).toHaveFocus();
  const synthesize = vi.spyOn(speech, "synthesize");
  expect(await press(" ")).toBe(true);
  expect(await press("r")).toBe(true);
  expect(synthesize).not.toHaveBeenCalled();
  for (let i = 0; i < LINES.length; i++) await press("Enter");
  expect(onDone).toHaveBeenCalledExactlyOnceWith("5 lines");
}

describe("ShadowBlock without a voice", () => {
  it.each(["en", "es"] as const)("shows the port's help in %s when there is no German voice", async (l1) => {
    const speech = createFakeSpeech({ state: "no-voice", help: HELP });
    const { onDone } = await show({ speech, l1 });
    expect(screen.getByText(HELP[l1])).toBeInTheDocument();
    expect(notice()).toMatch(l1 === "en" ? /no model audio/ : /No hay audio de ejemplo/);
    await expectTextOnly(speech, onDone);
  });

  it.each(["en", "es"] as const)("says in %s that the voice is not working", async (l1) => {
    const speech = createFakeSpeech({ state: "unavailable" });
    const { onDone } = await show({ speech, l1 });
    expect(notice()).toMatch(l1 === "en" ? /not working.*no model audio/ : /no funciona.*No hay audio/);
    await expectTextOnly(speech, onDone);
  });

  it("treats a voice check that fails as a voice that is not working", async () => {
    const speech = createFakeSpeech();
    speech.status = () => Promise.reject(new Error("no core"));
    const { onDone } = await show({ speech });
    expect(notice()).toMatch(/not working.*no model audio/);
    await expectTextOnly(speech, onDone);
  });

  it("can be worked through while the voice is still being checked", async () => {
    const speech = createFakeSpeech();
    let answer!: (status: VoiceStatus) => void;
    speech.status = () => new Promise((resolve) => (answer = resolve));
    const { onDone } = await show({ speech });
    expect(notice()).toMatch(/Checking for a voice/);
    await expectTextOnly(speech, onDone);
    // An answer that arrives later turns the audio on.
    await act(async () => answer({ state: "ready" }));
    expect(button("Listen (Space)")).toBeInTheDocument();
  });

  it.each(["synthesize", "play"] as const)("keeps the text and says so when %s fails", async (method) => {
    const speech = createFakeSpeech();
    vi.spyOn(speech, method).mockRejectedValueOnce(new Error("broken"));
    await show({ speech });
    await press(" ");
    expect(notice()).toMatch(/could not play this line.*try again/);
    expect(line(0)).toBeInTheDocument();
    await press(" ");
    expect(notice()).not.toMatch(/could not play/);
    expect(speech.played).toHaveLength(1);
  });

  it("drops the failure notice at the next line", async () => {
    const speech = createFakeSpeech();
    speech.play = () => Promise.reject(new Error("broken"));
    await show({ speech });
    await press(" ");
    await press("Enter");
    expect(notice()).not.toMatch(/could not play/);
  });
});

describe("ShadowBlock when the voice must be downloaded", () => {
  const needed = () => createFakeSpeech({ state: "needs-download", sizeMb: 63 });

  it("shows the size, downloads only when asked, then plays", async () => {
    const speech = needed();
    const download = vi.spyOn(speech, "download");
    await show({ speech });
    expect(notice()).toMatch(/not been downloaded.*no model audio/);
    expect(queryButton(/Listen/)).not.toBeInTheDocument();
    expect(download).not.toHaveBeenCalled();
    // As by keyboard: the button has the focus, and is gone once the voice is there.
    button("Download voice (63 MB)").focus();
    await click("Download voice (63 MB)");
    expect(queryButton(/Download/)).not.toBeInTheDocument();
    expect(line(0)).toHaveFocus();
    await press(" ");
    expect(speech.played).toHaveLength(1);
  });

  it("does nothing more while Enter is held on the download button", async () => {
    await show({ speech: needed() });
    expect(fireEvent.keyDown(button(/Download voice/), { key: "Enter", repeat: true })).toBe(false);
  });

  it("can be worked through without downloading", async () => {
    const speech = needed();
    const { onDone } = await show({ speech });
    await expectTextOnly(speech, onDone);
  });

  it("shows how far the download is and offers no second one", async () => {
    const speech = needed();
    speech.download = (onProgress) => {
      onProgress?.(0.4);
      return new Promise(() => {});
    };
    await show({ speech });
    await click(/Download voice/);
    expect(screen.getByText("Downloading the voice: 40%")).toBeInTheDocument();
    expect(queryButton(/Download voice/)).not.toBeInTheDocument();
  });

  it("says when the download failed and offers it again", async () => {
    const speech = needed();
    const working = speech.download;
    speech.download = () => Promise.reject(new Error("offline"));
    await show({ speech });
    await click(/Download voice/);
    expect(notice()).toMatch(/could not be downloaded/);
    speech.download = working;
    await click(/Download voice/);
    expect(notice()).not.toMatch(/could not be downloaded/);
    expect(button("Listen (Space)")).toBeInTheDocument();
  });
});

describe("ShadowBlock without lines", () => {
  it.each(["en", "es"] as const)("says so in %s and can be finished", async (l1) => {
    const speech = createFakeSpeech();
    const { onDone } = await show({ speech, lines: [], l1 });
    const message = screen.getByText(l1 === "en" ? "There are no lines to repeat today." : "Hoy no hay frases para repetir.");
    expect(message).toHaveAttribute("lang", l1);
    expect(queryButton(/Listen/)).not.toBeInTheDocument();
    const finish = button("Finish block");
    expect(finish).toHaveFocus();
    expect(fireEvent.keyDown(finish, { key: "Enter", repeat: true })).toBe(false);
    // Enter is left to the button, and Space plays nothing.
    expect(await press("Enter")).toBe(true);
    await press(" ");
    expect(speech.played).toEqual([]);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("No lines to shadow");
  });
});

describe("ShadowBlock in the session", () => {
  const [grammar] = sublevel.grammar;
  const lesson: Lesson = {
    plan: {
      day: "2026-01-15",
      sublevelId: "A2.2",
      lessonIndex: 1,
      themeId: "theme",
      blocks: [{ kind: "speak", minutes: 10, done: false }],
    },
    sublevel,
    grammar: grammar!,
    earlierGrammar: [],
    seed: 1,
    l1: "en",
    shadowLines: LINES,
  };

  it("is silent and deaf to its keys while paused, and goes on at the same line", async () => {
    const { speech, sounds } = lastingSpeech();
    render(<Session lesson={lesson} services={{ ...createFakeServices(), speech }} onExit={vi.fn()} />);
    await settle();
    await press("Enter");
    await press(" ");
    await press("Escape");
    expect(sounds[0]!.signal.aborted).toBe(true);
    await press(" ");
    await press("r");
    expect(sounds).toHaveLength(1);
    await click("Resume");
    expect(line(1)).toHaveFocus();
    await press(" ");
    expect(sounds[1]!.path).toBe(`tts/1/${LINES[1]}`);
  });

  it('ends the block with "5 lines"', async () => {
    render(<Session lesson={lesson} services={createFakeServices()} onExit={vi.fn()} />);
    await settle();
    for (let i = 0; i < LINES.length; i++) await press("Enter");
    expect(screen.getByRole("status")).toHaveTextContent("5 lines");
    expect(button("Continue")).toHaveFocus();
  });
});

const RECORD = "Record yourself (S)";
const STOP = "Stop recording (S)";
const heard = () => screen.queryByTestId("heard")?.textContent;
const marks = () => [...document.querySelectorAll("mark")].map((m) => m.textContent);

async function recordOnce(transcripts: Script["transcripts"], options: Options = {}) {
  const ai = createScriptedAiGateway({ transcripts });
  const view = await show({ ...options, ai });
  await click(RECORD);
  await click(STOP);
  return { ...view, ai };
}

/** A microphone that counts what was switched off without being stopped. */
function watchedSpeech() {
  const speech = createFakeSpeech();
  const cancel = vi.fn();
  const { record } = speech;
  const kinds: string[] = [];
  speech.record = async (kind) => {
    kinds.push(kind);
    return { ...(await record(kind)), cancel };
  };
  return { speech, cancel, kinds };
}

describe("ShadowBlock recording", () => {
  it("shows that the microphone is on, and plays nothing meanwhile", async () => {
    const { speech, kinds } = watchedSpeech();
    await show({ speech });
    await press("s");
    expect(kinds).toEqual(["shadow"]);
    expect(notice()).toMatch(/microphone is on/);
    expect(button(STOP)).toHaveAttribute("aria-pressed", "true");
    await press(" ");
    await press("r");
    expect(speech.played).toEqual([]);
  });

  it("stops the line that is playing when recording starts", async () => {
    const { speech, sounds } = lastingSpeech();
    await show({ speech });
    await press(" ");
    await press("s");
    expect(sounds[0]!.signal.aborted).toBe(true);
  });

  it("shows the transcript with the differing words marked, and plays the recording back", async () => {
    const { speech, ai } = await recordOnce([{ text: "ich komme von Peru", confidence: "sure" }]);
    expect(ai.calls).toEqual([{ role: "transcribe", input: { path: "recordings/shadow-1.webm" } }]);
    expect(heard()).toBe("ich komme von (differs) Peru");
    expect(marks()).toEqual(["von", "aus"]);
    expect(screen.getByTestId("missed")).toHaveTextContent("Ich komme aus (differs) Peru.");
    expect(document.body.textContent).not.toMatch(/\d+ ?%|score/i);
    await click("Play your recording");
    expect(speech.played).toEqual([{ path: "recordings/shadow-1.webm" }]);
    // The next line starts clean.
    await press("Enter");
    expect(heard()).toBeUndefined();
  });

  it("marks nothing when the words are the line\u0027s", async () => {
    await recordOnce([{ text: "ich komme aus Peru", confidence: "sure" }]);
    expect(marks()).toEqual([]);
    expect(screen.queryByTestId("missed")).not.toBeInTheDocument();
    expect(screen.getByText(/nothing about your pronunciation/)).toBeInTheDocument();
  });

  it("says that an unsure transcript is unsure, and marks nothing", async () => {
    await recordOnce([{ text: "Ich komme von Peru.", confidence: "unsure" }]);
    expect(heard()).toBe("Ich komme von Peru.");
    expect(screen.getByText(/not sure what it heard/)).toBeInTheDocument();
    expect(marks()).toEqual([]);
    expect(screen.queryByTestId("missed")).not.toBeInTheDocument();
  });

  it("says that the app heard nothing", async () => {
    await recordOnce([{ text: "  ", confidence: "unknown" }]);
    expect(screen.getByText(/heard nothing/)).toBeInTheDocument();
    expect(marks()).toEqual([]);
  });

  it.each([
    ["en", "offline", /Offline mode is on.*Settings/],
    ["es", "offline", /modo sin conexión.*Settings/],
    ["en", "network", /needs a connection/],
  ] as const)("says in %s, when %s, why it was not written down, and goes on", async (l1, kind, text) => {
    const { onDone } = await recordOnce([aiError(kind)], { l1, lines: LINES.slice(0, 1) });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/Talk/)).not.toBeInTheDocument();
    expect(heard()).toBeUndefined();
    await press("Enter");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("1 line");
  });

  it("can try a failed transcription again", async () => {
    await recordOnce([aiError("rate-limited"), { text: "Ich komme aus Peru.", confidence: "sure" }]);
    expect(screen.getByText(/limiting requests/)).toBeInTheDocument();
    expect(screen.queryByText(/needs a connection/)).not.toBeInTheDocument();
    await click("Try again");
    expect(heard()).toBe("Ich komme aus Peru.");
  });

  it("drops a transcript that arrives after the next line", async () => {
    const ai = createScriptedAiGateway();
    let answer = () => {};
    ai.transcribe = () => new Promise((resolve) => (answer = () => resolve({ text: "spät", confidence: "sure" })));
    await show({ ai });
    await click(RECORD);
    await click(STOP);
    expect(screen.getByText(/Writing down/)).toBeInTheDocument();
    await press("Enter");
    answer();
    await settle();
    expect(heard()).toBeUndefined();
  });

  it.each(["the next line", "Pause", "leaving"])("switches the microphone off on %s", async (how) => {
    const { speech, cancel } = watchedSpeech();
    const view = await show({ speech });
    await click(RECORD);
    if (how === "the next line") await press("Enter");
    else if (how === "Pause") view.setPaused(true);
    else view.unmount();
    expect(cancel).toHaveBeenCalled();
    if (how === "Pause") expect(notice()).toMatch(/nothing was saved/);
    if (how === "the next line") expect(button(RECORD)).toBeInTheDocument();
  });

  it.each([
    ["NotAllowedError", /not allowed to use the microphone/],
    ["NotFoundError", /No microphone was found/],
  ])("explains %s and shadows as before", async (name, message) => {
    const speech = createFakeSpeech();
    speech.record = () => Promise.reject(Object.assign(new Error("no"), { name }));
    const { onDone } = await show({ speech, lines: LINES.slice(0, 1) });
    await click(RECORD);
    expect(notice()).toMatch(message);
    await press(" ");
    expect(speech.played).toHaveLength(1);
    await press("Enter");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("1 line");
  });
});

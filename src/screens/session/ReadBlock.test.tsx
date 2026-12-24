import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import type { Sublevel, VocabularyItem } from "@/content/types";
import type { GeneratorInput, L1 } from "@/ports/ai-gateway";
import type { Card } from "@/ports/card-store";
import type { LemmaTables } from "@/ports/lemma-source";
import type { Block } from "@/ports/session";
import type { StoredText } from "@/ports/text-store";
import { aiError, createScriptedAiGateway, type Script } from "@/test/fakes/ai-gateway";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { createKnownLemmas, createLemmaSource } from "@/test/fakes/stores";
import { ReadBlock } from "./ReadBlock";
import type { Services } from "./types";

const TEXT =
  "Ich gehe heute zum Amt. Ich rufe dich an.\n" +
  "– <script>alert(1)</script> ist nur Text, und ich gehe heute. Ich gehe heute zum Amt und ich gehe heute. Kaution.";
// Every word of TEXT is known except "Kaution", which is under 5%, so the engine lets it through.
// The script tag is one run between spaces but three words.
const WORDS = 27;
const BUTTONS = 29;

const entry = (pos: string) => ({ rank: 1, perMillion: 1, pos: [pos], genders: [], plurals: [] });
const known = ["ich", "gehen", "heute", "zu", "Amt", "rufen", "du", "an", "script", "alert", "sein", "nur", "Text", "und"];
const tables: LemmaTables = {
  lemmas: new Map([...known, "Kaution"].map((lemma) => [lemma, entry("noun")])),
  forms: new Map([
    ["gehe", ["gehen"]],
    ["rufe", ["rufen"]],
    ["zum", ["zu"]],
    ["dich", ["du"]],
    ["ist", ["sein"]],
  ]),
};

const a22 = getSublevel("A2.2");
const base = {
  frequencyRank: 1,
  sublevel: "A2.2",
  example: { de: "-", en: "-", es: "-" },
} as const;
const amt: VocabularyItem = {
  ...base,
  id: "v-amt",
  lemma: "Amt",
  pos: "noun",
  article: "das",
  plural: "Ämter",
  translations: { en: ["office"], es: ["oficina"] },
};
const anrufen: VocabularyItem = {
  ...base,
  id: "v-anrufen",
  lemma: "anrufen",
  pos: "verb",
  verb: { present3sg: "ruft an", partizip2: "angerufen", auxiliary: "haben", separable: true },
  translations: { en: ["to call"], es: ["llamar"] },
};
const kaution: VocabularyItem = {
  ...base,
  id: "v-kaution",
  lemma: "Kaution",
  pos: "noun",
  article: "die",
  plural: "Kautionen",
  translations: { en: ["deposit"], es: ["fianza"] },
};
const sublevel: Sublevel = { ...a22, vocabulary: [amt, anrufen, kaution] };
const theme = a22.themes[0]!;
const grammar = a22.grammar[0]!;

const reply = (text = TEXT, title = "Beim Amt") => ({ title, text });

function setup(generator: NonNullable<Script["generator"]> = [reply()]) {
  const ai = createScriptedAiGateway({ generator });
  const services: Services = {
    ...createFakeServices(),
    ai,
    known: createKnownLemmas(known),
    lemmas: createLemmaSource(tables),
    speech: createFakeSpeech({ state: "needs-download", sizeMb: 60 }),
  };
  return { services, ai };
}

function open(services: Services, { l1 = "en" as L1, paused = false } = {}) {
  const onDone = vi.fn();
  const onShadowLines = vi.fn();
  const props = {
    block: { kind: "input" as const, minutes: 20, done: false },
    plan: { day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: theme.id, blocks: [] as Block[] },
    sublevel,
    grammar,
    l1,
    services,
    paused,
    secondsDone: 0,
    onDone,
    onShadowLines,
  };
  const view = render(<ReadBlock {...props} />);
  const pause = (value: boolean) => view.rerender(<ReadBlock {...props} paused={value} />);
  return { ...view, onDone, onShadowLines, pause };
}

const cache = (services: Services, createdAt: string, title: string, text = TEXT): Promise<StoredText> =>
  services.texts.save({
    sublevelId: "A2.2",
    themeId: theme.id,
    grammarPointId: grammar.id,
    title,
    text,
    coverage: 1,
    model: "m",
    promptVersion: "1.0.0",
    createdAt,
  });

const YESTERDAY = "2026-01-14T09:00:00.000Z";
const titled = (name = "Beim Amt") => screen.findByRole("heading", { name });
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const word = (name: string, nth = 0) => screen.getAllByRole("button", { name })[nth]!;
const openWord = (name: string) => fireEvent.click(word(name));
const panel = () => screen.getByRole("region", { name: "Word" });
const cards = async (services: Services) => (await services.cards.all()).map((c) => `${c.itemId} ${c.direction}`);

const card = (itemId: string, lemma: string, state: Card["state"] = "new"): Card => ({
  itemId,
  direction: "production",
  lemma,
  state,
  due: YESTERDAY,
  stability: 3,
  difficulty: 3,
  scheduledDays: 1,
  learningSteps: 0,
  reps: 4,
  lapses: 0,
  lastReview: null,
  suspended: false,
});

/** Answers `count` new words today, which leaves 10 minus that many. */
async function introduce(services: Services, count: number) {
  for (let i = 0; i < count; i++) {
    await services.cards.save([card(`v-old-${i}`, `alt${i}`, "learning")]);
    await services.reviews.append({
      itemId: `v-old-${i}`,
      direction: "production",
      rating: "good",
      at: "2026-01-15T08:00:00.000Z",
      day: "2026-01-15",
      answeredBy: "typed",
      previousState: "new",
    });
  }
}

describe("ReadBlock: the text", () => {
  it("shows today's text large, as plain text, and hands on the lines to shadow", async () => {
    const { services, ai } = setup();
    const { container, onShadowLines } = open(services);
    expect(screen.getByRole("status")).toHaveTextContent("Getting today's text");

    expect(await titled()).toHaveFocus();
    expect(container).toHaveTextContent("– <script>alert(1)</script> ist nur Text");
    expect(container.querySelector("script")).toBeNull();
    expect(word("gehe").closest("div")).toHaveClass("text-2xl");
    expect(word("gehe").closest("div")).toHaveAttribute("lang", "de");
    expect(onShadowLines).toHaveBeenCalledWith(expect.arrayContaining(["Ich gehe heute zum Amt."]));
    expect(screen.queryByText(/earlier text/)).not.toBeInTheDocument();
    expect(ai.calls[0]?.input as GeneratorInput).toMatchObject({ words: 80, theme: theme.title.de });
    expect(await services.texts.list({ sublevelId: "A2.2" })).toHaveLength(1);
  });

  it("uses the text made earlier today and asks for no second one", async () => {
    const { services, ai } = setup();
    await cache(services, "2026-01-15T06:00:00.000Z", "Von heute");
    open(services);
    await titled("Von heute");
    expect(ai.calls).toHaveLength(0);
    expect(screen.queryByText(/earlier text/)).not.toBeInTheDocument();
  });

  it("counts today's new words as known", async () => {
    const { services } = setup([reply("Kaution Kaution Kaution")]);
    await services.cards.save([card("v-kaution", "Kaution")]);
    open(services);
    await titled();
  });

  it("counts a word first answered today as known", async () => {
    const { services } = setup([reply("Kaution Kaution Kaution")]);
    await services.cards.save([card("v-kaution", "Kaution", "learning")]);
    await services.reviews.append({
      itemId: "v-kaution",
      direction: "production",
      rating: "good",
      at: "2026-01-15T08:00:00.000Z",
      day: "2026-01-15",
      answeredBy: "typed",
      previousState: "new",
    });
    open(services);
    await titled();
  });

  it.each([
    ["no-key", "No key for an AI provider is saved"],
    ["network", "needs a connection"],
    ["rate-limited", "provider is busy"],
  ] as const)("shows an earlier text and says why (%s)", async (kind, message) => {
    const { services } = setup([aiError(kind)]);
    await cache(services, YESTERDAY, "Von gestern");
    const { onShadowLines } = open(services);
    await titled("Von gestern");
    expect(screen.getByRole("status")).toHaveTextContent("This is an earlier text, made on 2026-01-14.");
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(onShadowLines).toHaveBeenCalled();
  });

  it("sends nothing in offline mode", async () => {
    const { services, ai } = setup();
    await services.settings.set("offlineMode", true);
    await cache(services, YESTERDAY, "Von gestern");
    open(services);
    await titled("Von gestern");
    expect(screen.getByRole("status")).toHaveTextContent("Offline mode is on");
    expect(ai.calls).toHaveLength(0);
  });

  it("can try for a new text after showing an earlier one", async () => {
    const { services } = setup([aiError("network"), reply()]);
    await cache(services, YESTERDAY, "Von gestern");
    open(services);
    await titled("Von gestern");
    click("Try for a new text");
    await titled();
  });

  it("says there is none, lets the learner retry and finish", async () => {
    const hard = reply("Xylofon Xylofon");
    const { services } = setup([hard, hard, hard, aiError("no-key")]);
    const { onDone, onShadowLines } = open(services, { l1: "es" });
    await screen.findByText("Ningún texto nuevo tenía suficientes palabras que conozcas.");
    expect(screen.getByText(/Hoy no hay ningún texto/)).toBeInTheDocument();
    click("Try again");
    await screen.findByText(/No hay ninguna clave/);
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("No text today");
    expect(onShadowLines).not.toHaveBeenCalled();
  });

  it("shows a failing store and still finishes", async () => {
    const { services } = setup();
    const list = services.texts.list;
    services.texts.list = async () => {
      throw new Error("disk full");
    };
    const { onDone } = open(services);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.getByRole("alert")).toHaveTextContent("disk full");
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("No text today");

    services.texts.list = list;
    click("Try again");
    await titled();
  });

  it("can be skipped while loading, and then keeps nothing", async () => {
    const { services } = setup();
    let answer = () => {};
    const complete = services.ai.complete;
    const asked = vi.fn();
    services.ai = {
      ...services.ai,
      complete: async (role, input) => {
        asked();
        await new Promise<void>((resolve) => (answer = resolve));
        return complete(role, input);
      },
    };
    const { onDone, unmount } = open(services);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    click("Skip reading");
    expect(onDone).toHaveBeenCalledWith("Reading skipped");
    unmount();
    await act(async () => answer());
    expect(await services.texts.list({ sublevelId: "A2.2" })).toEqual([]);
  });
});

describe("ReadBlock: words", () => {
  it("is one Tab stop, with the arrow keys, Home and End to move between words", async () => {
    const { services } = setup();
    const { container } = open(services);
    await titled();
    const words = [...container.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];
    expect(words).toHaveLength(BUTTONS);
    const stops = () => words.filter((w) => w.tabIndex === 0);
    expect(stops()).toEqual([words[0]]);

    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    act(() => words[0]!.focus());
    press("ArrowRight");
    expect(words[1]).toHaveFocus();
    expect(stops()).toEqual([words[1]]);
    press("End");
    expect(words.at(-1)).toHaveFocus();
    press("ArrowRight");
    expect(words.at(-1)).toHaveFocus();
    press("Home");
    press("ArrowLeft");
    expect(words[0]).toHaveFocus();
  });

  it("shows the base word and the meaning, and makes both cards once", async () => {
    const { services } = setup();
    const { onDone } = open(services, { l1: "es" });
    await titled();
    openWord("Amt");
    expect(panel()).toHaveTextContent("das Amt, die Ämter");
    expect(panel()).toHaveTextContent("oficina");
    click("Add card");
    await screen.findByText(/Tarjeta añadida/);
    expect(word("Amt")).toHaveFocus();
    expect(await cards(services)).toEqual(["v-amt production", "v-amt recognition"]);
    expect(screen.queryByRole("button", { name: "Add card" })).not.toBeInTheDocument();

    click("Finish without summary");
    expect(onDone).toHaveBeenCalledWith(`${WORDS} words, 1 new card`);
  });

  it("does not save over a card the learner already has", async () => {
    const { services } = setup();
    const mine = card("v-amt", "Amt", "review");
    await services.cards.save([mine]);
    open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    await screen.findByText("You already have a card for this word.");
    expect(await services.cards.all()).toEqual([mine]);
  });

  it("adds no card when today's new words are used up", async () => {
    const { services } = setup();
    await introduce(services, 10);
    const { onDone } = open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    await screen.findByText(/today's new words are full/);
    expect(await cards(services)).not.toContain("v-amt production");
    click("Finish without summary");
    expect(onDone).toHaveBeenCalledWith(`${WORDS} words, 0 new cards`);
  });

  it("adds one card at a time, so two quick clicks cannot pass the limit", async () => {
    const { services } = setup();
    await introduce(services, 9);
    const save = vi.spyOn(services.cards, "save");
    save.mockClear();
    open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    openWord("Kaution");
    click("Add card");
    await waitFor(() => expect(screen.getByRole("button", { name: "Add card" })).toBeInTheDocument());
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("says when a card could not be saved, and can try again", async () => {
    const { services } = setup();
    vi.spyOn(services.cards, "save").mockRejectedValueOnce(new Error("locked"));
    open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    await screen.findByText(/card could not be saved/);
    click("Add card");
    await screen.findByText(/Card added/);
  });

  it("finds a separable verb by its two parts", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("rufe");
    expect(panel()).toHaveTextContent("anrufen");
    expect(panel()).toHaveTextContent("to call");
  });

  it("says so for a word it has no translation for, and offers no card", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("ist");
    expect(panel()).toHaveTextContent("sein");
    expect(panel()).toHaveTextContent("no translation for this word");
    expect(screen.queryByRole("button", { name: "Add card" })).not.toBeInTheDocument();
  });

  it("underlines the words the engine counts as unknown", async () => {
    const { services } = setup();
    open(services);
    await titled();
    expect(word("Kaution")).toHaveAttribute("data-new");
    expect(word("Amt")).not.toHaveAttribute("data-new");
    openWord("Kaution");
    expect(panel()).toHaveTextContent("may be new to you");
  });

  it("closes a word with Esc without letting the session pause, and returns to the word", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("Amt");
    // false: the event was cancelled, which is what tells the session to leave it alone.
    expect(fireEvent.keyDown(button("Add card"), { key: "Escape" })).toBe(false);
    expect(screen.queryByRole("region", { name: "Word" })).not.toBeInTheDocument();
    expect(word("Amt")).toHaveFocus();
    expect(fireEvent.keyDown(word("Amt"), { key: "Escape" })).toBe(true);
  });
});

describe("ReadBlock: retell", () => {
  const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your summary" });
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const save = () => click("Save summary (Ctrl+Enter)");

  async function retell(services: Services) {
    const view = open(services);
    await titled();
    click("Retell the text");
    return view;
  }

  it("hides the text, stores the summary as an attempt and then shows both", async () => {
    const { services, ai } = setup();
    const { container, onDone } = await retell(services);
    expect(field()).toHaveFocus();
    expect(container).not.toHaveTextContent("Kaution");

    type("  Ich gehe zum Amt.  ");
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
    await screen.findByText(/does not check or score it/);
    const [text] = await services.texts.list({ sublevelId: "A2.2" });
    expect(await services.attempts.list()).toEqual([
      expect.objectContaining({
        kind: "retell",
        sublevelId: "A2.2",
        taskId: text!.id,
        response: "Ich gehe zum Amt.",
        feedback: null,
        at: "2026-01-15T09:00:00.000Z",
      }),
    ]);
    expect(container).toHaveTextContent("Kaution");
    expect(ai.calls).toHaveLength(1);
    expect(button("Finish block")).toHaveFocus();
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith(`${WORDS} words, 0 new cards`);
  });

  it("does not store an empty summary", async () => {
    const { services } = setup();
    await retell(services);
    type("   ");
    save();
    expect(field()).toHaveFocus();
    expect(await services.attempts.list()).toEqual([]);
  });

  it("keeps the draft when the learner looks at the text again", async () => {
    const { services } = setup();
    await retell(services);
    type("Ich gehe");
    click("Back to the text");
    expect(await titled()).toHaveFocus();
    click("Retell the text");
    expect(field()).toHaveValue("Ich gehe");
  });

  it("keeps the summary when saving fails", async () => {
    const { services } = setup();
    vi.spyOn(services.attempts, "save").mockRejectedValueOnce(new Error("disk full"));
    await retell(services);
    type("Ich gehe zum Amt.");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("It is still here");
    expect(field()).toHaveValue("Ich gehe zum Amt.");
    save();
    await screen.findByText(/Your summary is saved/);
    expect(await services.attempts.list()).toHaveLength(1);
  });

  it("types German letters at the cursor", async () => {
    const { services } = setup();
    await retell(services);
    type("fr");
    field().setSelectionRange(2, 2);
    click("ü");
    fireEvent.click(button("ä"), { shiftKey: true });
    expect(field()).toHaveValue("früÄ");
  });
});

describe("ReadBlock: audio", () => {
  it("says nothing about listening without a voice", async () => {
    const { services } = setup();
    open(services);
    await titled();
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Listen" })).not.toBeInTheDocument();
  });

  it("plays the whole text, and pausing the session stops it", async () => {
    const { services } = setup();
    let signal: AbortSignal | undefined;
    const synthesize = vi.fn(async () => ({ path: "tts/x" }));
    services.speech = {
      ...createFakeSpeech(),
      synthesize,
      play: (_clip, opts) => {
        signal = opts?.signal;
        return new Promise((resolve) => signal?.addEventListener("abort", () => resolve()));
      },
    };
    const { pause } = open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(signal).toBeDefined());
    expect(synthesize).toHaveBeenCalledWith(TEXT);
    click("Stop");
    expect(signal?.aborted).toBe(true);

    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(signal?.aborted).toBe(false));
    pause(true);
    expect(signal?.aborted).toBe(true);
  });

  it("says when the text cannot be played", async () => {
    const { services } = setup();
    services.speech = {
      ...createFakeSpeech(),
      synthesize: async () => {
        throw new Error("no voice");
      },
    };
    open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be played");
  });
});

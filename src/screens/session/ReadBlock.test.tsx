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
  "– <script>alert(1)</script> ist nur Text, und ich gehe heute. Ich gehe heute zum Amt und ich gehe heute. " +
  "Ich gehe heute zum Amt und ich gehe heute zum Amt und ich gehe. Kaution.";
// Every word of TEXT is known except "Kaution", which is under 5%, so the engine lets it through.
// The script tag is one run between spaces but three words.
const WORDS = 41;
const BUTTONS = 43;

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
const olderNotice = () => screen.getByText(/This is an earlier text, made on/);
const noPanel = () => expect(screen.queryByRole("region", { name: "Word" })).not.toBeInTheDocument();
/** A promise the test settles when it likes, for a slow store, voice or provider. */
function held<T = void>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (release = resolve));
  return { promise, release };
}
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
    const { services } = setup([reply("Kaution ".repeat(40))]);
    await services.cards.save([card("v-kaution", "Kaution")]);
    open(services);
    await titled();
  });

  it("counts a word first answered today as known", async () => {
    const { services } = setup([reply("Kaution ".repeat(40))]);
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
    ["network", "cannot be reached or has a fault"],
    ["rate-limited", "provider is busy"],
  ] as const)("shows an earlier text and says why (%s)", async (kind, message) => {
    const { services } = setup([aiError(kind)]);
    await cache(services, YESTERDAY, "Von gestern");
    const { onShadowLines } = open(services);
    await titled("Von gestern");
    expect(olderNotice()).toHaveTextContent("made on 2026-01-14.");
    expect(olderNotice()).toHaveTextContent(message);
    expect(onShadowLines).toHaveBeenCalled();
  });

  it.each([
    [401, "The AI provider refused your key. Check the key in Settings."],
    [500, "The AI provider cannot be reached or has a fault."],
    [400, "The AI provider refused the request."],
  ])("says what HTTP status %i means", async (status, message) => {
    const { services } = setup([Object.assign(aiError("http"), { status })]);
    await cache(services, YESTERDAY, "Von gestern");
    open(services);
    await titled("Von gestern");
    expect(olderNotice()).toHaveTextContent(message);
  });

  it("sends nothing in offline mode", async () => {
    const { services, ai } = setup();
    await services.settings.set("offlineMode", true);
    await cache(services, YESTERDAY, "Von gestern");
    open(services);
    await titled("Von gestern");
    expect(olderNotice()).toHaveTextContent("Offline mode is on");
    expect(ai.calls).toHaveLength(0);
  });

  it("hands the engine the earlier sublevels, whose small words count as known", async () => {
    const { services } = setup([reply("und ".repeat(40), "Und")]);
    services.known = createKnownLemmas();
    services.lemmas = createLemmaSource({ lemmas: new Map([["und", entry("conj")]]), forms: new Map() });
    open(services);
    await titled("Und");
  });

  it.each([
    ["a suspended card", [{ ...card("v-kaution", "Kaution"), suspended: true }]],
    [
      "a word waiting for another day",
      [...Array.from({ length: 10 }, (_, i) => card(`v-wait-${i}`, `warte${i}`)), card("v-zzz", "Kaution")],
    ],
  ])("does not count %s as known", async (_what, saved) => {
    const hard = reply("Kaution ".repeat(40));
    const { services } = setup([hard, hard, hard]);
    await services.cards.save(saved);
    open(services);
    await screen.findByText("No new text passed Weg's check: each was too short, too long or had too many words you do not know.");
  });

  it("asks for a new text on request when today's no longer passes", async () => {
    const { services, ai } = setup([reply(TEXT, "Ein neuer")]);
    await cache(services, YESTERDAY, "Von gestern");
    await cache(services, "2026-01-15T06:00:00.000Z", "Zu schwer", "Xylofon Xylofon");
    open(services);
    await titled("Von gestern");
    expect(ai.calls).toHaveLength(0);
    expect(screen.getByText(/made today no longer has enough words/)).toBeInTheDocument();
    click("Try for a new text");
    await titled("Ein neuer");
    expect(ai.calls).toHaveLength(1);
  });

  it("asks on request when today's text fails and there is no other", async () => {
    const { services } = setup([reply(TEXT, "Ein neuer")]);
    await cache(services, "2026-01-15T06:00:00.000Z", "Zu schwer", "Xylofon Xylofon");
    open(services);
    await screen.findByText(/made today no longer has enough words/);
    click("Try again");
    await titled("Ein neuer");
  });

  it("takes the focus back after a text that arrived during a pause", async () => {
    const { services } = setup();
    const gate = held();
    const complete = services.ai.complete;
    services.ai = { ...services.ai, complete: async (role, input) => (await gate.promise, complete(role, input)) };
    const view = open(services);
    view.pause(true);
    // In the app the hidden block cannot hold the focus.
    (document.activeElement as HTMLElement).blur();
    await act(async () => gate.release());
    const heading = await titled();
    (document.activeElement as HTMLElement | null)?.blur();
    view.pause(false);
    expect(heading).toHaveFocus();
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
    const hard = reply("Xylofon ".repeat(40));
    const { services } = setup([hard, hard, hard, aiError("no-key")]);
    const { onDone, onShadowLines } = open(services, { l1: "es" });
    await screen.findByText("Ningún texto nuevo ha pasado la comprobación de Weg: eran demasiado cortos, demasiado largos o tenían demasiadas palabras que no conoces.");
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
    await screen.findByText(/Tarjeta guardada. Estará entre las primeras/);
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

  it("saves a tapped word even when today's new words are used up", async () => {
    const { services } = setup();
    await introduce(services, 10);
    open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    await screen.findByText(/It will be among the first new words in your next word session/);
    expect(await cards(services)).toEqual(expect.arrayContaining(["v-amt production", "v-amt recognition"]));
  });

  it("saves both of two quick clicks on different words, and leaves the focus where it is", async () => {
    const { services } = setup();
    const gate = held();
    const save = services.cards.save;
    services.cards.save = async (all) => {
      await gate.promise;
      await save(all);
    };
    const { onDone } = open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    openWord("Kaution");
    click("Add card");
    act(() => button("Close (Esc)").focus());
    await act(async () => gate.release());
    await waitFor(async () => expect(await cards(services)).toHaveLength(4));
    expect(button("Close (Esc)")).toHaveFocus();
    click("Finish without summary");
    expect(onDone).toHaveBeenCalledWith(`${WORDS} words, 2 new cards`);
  });

  it("saves once for two quick clicks on the same word", async () => {
    const { services } = setup();
    const gate = held();
    const save = vi.fn(services.cards.save);
    services.cards.save = async (all) => {
      await gate.promise;
      await save(all);
    };
    open(services);
    await titled();
    openWord("Amt");
    click("Add card");
    click("Add card");
    await act(async () => gate.release());
    await screen.findByText(/Card saved/);
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/already have a card/)).not.toBeInTheDocument();
  });

  it("gives the focus back to the word when the focused Add button goes away", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("Amt");
    act(() => button("Add card").focus());
    click("Add card");
    await screen.findByText(/Card saved/);
    expect(word("Amt")).toHaveFocus();
  });

  it("gives the meaning of a word of an earlier sublevel, and can save it", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("ist");
    expect(panel()).toHaveTextContent("to be");
    fireEvent.click(screen.getByRole("button", { name: /^Add card/ }));
    await screen.findByText(/Card saved/);
    expect(await cards(services)).toEqual([expect.stringMatching(/ production$/), expect.stringMatching(/ recognition$/)]);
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
    await screen.findByText(/Card saved/);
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
    openWord("alert");
    expect(panel()).toHaveTextContent("alert");
    expect(panel()).toHaveTextContent("not in the vocabulary up to your sublevel");
    expect(screen.queryByRole("button", { name: /^Add card/ })).not.toBeInTheDocument();
  });

  it("has the live region in place before the first word is opened", async () => {
    const { services } = setup();
    open(services);
    await titled();
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();
    openWord("Amt");
    expect(region).toHaveTextContent("das Amt");
  });

  it("underlines the words the engine counts as unknown", async () => {
    const { services } = setup();
    open(services);
    await titled();
    expect(word("Kaution")).toHaveAttribute("data-new");
    expect(word("Amt")).not.toHaveAttribute("data-new");
    expect(word("Kaution")).toHaveAccessibleDescription("This word may be new to you.");
    expect(word("Amt")).not.toHaveAccessibleDescription();
    openWord("Kaution");
    expect(panel()).toHaveTextContent("may be new to you");
  });

  it("marks an unknown split verb as new, on the text and on its card", async () => {
    const { services } = setup();
    // The bare verb is known, the joined one is not.
    services.lemmas = createLemmaSource({
      forms: tables.forms,
      lemmas: new Map([...tables.lemmas, ["rufen", entry("verb")], ["anrufen", entry("verb")]]),
    });
    open(services);
    await titled();
    expect(word("rufe")).toHaveAttribute("data-new");
    openWord("rufe");
    expect(panel()).toHaveTextContent("anrufen");
    expect(panel()).toHaveTextContent("may be new to you");
  });

  it("closes a word with Esc without letting the session pause, and returns to the word", async () => {
    const { services } = setup();
    open(services);
    await titled();
    openWord("Amt");
    // false: the event was cancelled, which is what tells the session to leave it alone.
    expect(fireEvent.keyDown(button("Add card"), { key: "Escape" })).toBe(false);
    noPanel();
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

  const pendingSave = (services: Services) => {
    const gate = held();
    const save = vi.fn(services.attempts.save);
    services.attempts.save = async (attempt) => {
      await gate.promise;
      return save(attempt);
    };
    return { save, finish: () => act(async () => gate.release()) };
  };

  it("saves once however often it is asked to, and not for a held Ctrl+Enter", async () => {
    const { services } = setup();
    const { save: saved, finish } = pendingSave(services);
    await retell(services);
    type("Ich gehe.");
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, repeat: true });
    await act(async () => {});
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
    save();
    await finish();
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("does not save on a held Ctrl+Enter alone", async () => {
    const { services } = setup();
    await retell(services);
    type("Ich gehe.");
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, repeat: true });
    await act(async () => {});
    expect(await services.attempts.list()).toEqual([]);
  });

  it("stores the summary in the composed form of the umlauts", async () => {
    const { services } = setup();
    await retell(services);
    type("fru\u0308h");
    save();
    await screen.findByText(/Your summary is saved/);
    expect((await services.attempts.list())[0]?.response).toBe("fr\u00fch");
  });

  it("keeps what is typed while a save runs, and says it is not saved", async () => {
    const { services } = setup();
    const { finish } = pendingSave(services);
    const { onDone } = await retell(services);
    type("Ich gehe.");
    save();
    type("Ich gehe. Heute.");
    await finish();
    expect(await screen.findByText(/What you typed since is not saved yet/)).toBeInTheDocument();
    expect(field()).toHaveValue("Ich gehe. Heute.");
    click("Finish without summary");
    expect(onDone).not.toHaveBeenCalled();
    click("Keep my summary");
    save();
    await finish();
    await screen.findByText(/Your summary is saved/);
    expect((await services.attempts.list()).map((a) => a.response)).toEqual(["Ich gehe.", "Ich gehe. Heute."]);
  });

  it("puts the focus in the field after Keep my summary", async () => {
    const { services } = setup();
    await retell(services);
    type("Ich gehe");
    click("Finish without summary");
    click("Keep my summary");
    expect(field()).toHaveFocus();
  });

  it("drops the question about leaving when the summary is saved", async () => {
    const { services } = setup();
    await retell(services);
    type("Ich gehe");
    click("Finish without summary");
    save();
    await screen.findByText(/Your summary is saved/);
    expect(screen.queryByRole("button", { name: "Keep my summary" })).not.toBeInTheDocument();
  });

  it("takes back the note and the error of an earlier save when saving again", async () => {
    const { services } = setup();
    const save0 = services.attempts.save;
    const { finish } = pendingSave(services);
    await retell(services);
    type("Ich gehe.");
    save();
    type("Ich gehe. Heute.");
    await finish();
    await screen.findByText(/What you typed since is not saved yet/);
    services.attempts.save = async () => {
      throw new Error("disk full");
    };
    save();
    expect(await screen.findByText(/disk full/)).toBeInTheDocument();
    expect(screen.queryByText(/What you typed since is not saved yet/)).not.toBeInTheDocument();
    services.attempts.save = save0;
    save();
    await screen.findByText(/Your summary is saved/);
    expect(screen.queryByText(/disk full/)).not.toBeInTheDocument();
  });

  it("takes no held Enter on its buttons", async () => {
    const { services } = setup();
    await retell(services);
    expect(fireEvent.keyDown(button("Back to the text"), { key: "Enter", repeat: true })).toBe(false);
  });

  it("takes the error away while it saves again", async () => {
    const { services } = setup();
    const save0 = services.attempts.save;
    services.attempts.save = async () => {
      throw new Error("disk full");
    };
    await retell(services);
    type("Ich gehe.");
    save();
    await screen.findByText(/disk full/);
    services.attempts.save = save0;
    const { finish } = pendingSave(services);
    save();
    expect(screen.queryByText(/disk full/)).not.toBeInTheDocument();
    await finish();
  });

  it("does not carry the error of a save over to a new text", async () => {
    const { services } = setup([aiError("network"), reply()]);
    await cache(services, YESTERDAY, "Von gestern");
    services.attempts.save = async () => {
      throw new Error("disk full");
    };
    open(services);
    await titled("Von gestern");
    click("Retell the text");
    type("Ich gehe.");
    save();
    await screen.findByText(/disk full/);
    type("");
    click("Back to the text");
    click("Try for a new text");
    await titled();
    click("Retell the text");
    expect(screen.queryByText(/disk full/)).not.toBeInTheDocument();
  });

  it("asks before finishing with a summary that is not saved", async () => {
    const { services } = setup();
    const { onDone } = await retell(services);
    type("Ich gehe");
    click("Back to the text");
    click("Finish without summary");
    expect(screen.getByRole("alert")).toHaveTextContent("not saved");
    expect(onDone).not.toHaveBeenCalled();
    click("Keep my summary");
    expect(field()).toHaveValue("Ich gehe");
    click("Finish without summary");
    click("Discard and finish");
    expect(onDone).toHaveBeenCalledWith(`${WORDS} words, 0 new cards`);
    expect(await services.attempts.list()).toEqual([]);
  });

  it("brings back the draft when the session was left and opened again", async () => {
    const { services } = setup();
    const first = await retell(services);
    type("Ich gehe");
    first.pause(true);
    first.unmount();
    await retell(services);
    expect(field()).toHaveValue("Ich gehe");
  });

  it.each(["saved", "discarded"])("does not bring back a draft that was %s", async (how) => {
    const { services } = setup();
    const first = await retell(services);
    type("Ich gehe");
    if (how === "saved") {
      save();
      await screen.findByText(/Your summary is saved/);
    } else {
      click("Finish without summary");
      click("Discard and finish");
    }
    first.unmount();
    await retell(services);
    expect(field()).toHaveValue("");
  });

  it("keeps a newer draft when a save from before leaving ends late", async () => {
    const { services } = setup();
    const { finish } = pendingSave(services);
    const first = await retell(services);
    type("Ich gehe.");
    save();
    first.unmount();
    const second = await retell(services);
    type("Ich gehe. Heute.");
    await finish();
    second.unmount();
    await retell(services);
    expect(field()).toHaveValue("Ich gehe. Heute.");
  });

  it("forgets the notices about one text when another is shown", async () => {
    const { services } = setup([aiError("network"), reply(TEXT, "Ein neuer")]);
    await cache(services, YESTERDAY, "Von gestern");
    const { finish } = pendingSave(services);
    open(services);
    await titled("Von gestern");
    click("Retell the text");
    type("Ich gehe.");
    save();
    type("Ich gehe. Heute.");
    await finish();
    await screen.findByText(/What you typed since/);
    type("");
    click("Back to the text");
    click("Try for a new text");
    await titled("Ein neuer");
    click("Retell the text");
    expect(screen.queryByText(/What you typed since/)).not.toBeInTheDocument();
  });

  it("shows the saved summary when the save ends while the session is paused", async () => {
    const { services } = setup();
    const { finish } = pendingSave(services);
    const view = await retell(services);
    type("Ich gehe.");
    save();
    view.pause(true);
    await finish();
    view.pause(false);
    expect(screen.getByText(/Your summary is saved/)).toBeInTheDocument();
    expect(button("Finish block")).toBeInTheDocument();
  });

  it("keeps the text of an unsaved summary, also an older one", async () => {
    const { services, ai } = setup([aiError("network"), reply(TEXT, "Ein neuer")]);
    await cache(services, YESTERDAY, "Von gestern");
    const first = open(services);
    await titled("Von gestern");
    click("Retell the text");
    type("Ich gehe");
    click("Back to the text");
    expect(screen.queryByRole("button", { name: "Try for a new text" })).not.toBeInTheDocument();
    first.unmount();

    open(services);
    await titled("Von gestern");
    expect(ai.calls).toHaveLength(1);
    expect(olderNotice()).toHaveTextContent("made on 2026-01-14.");
    click("Retell the text");
    expect(field()).toHaveValue("Ich gehe");
    type("");
    click("Back to the text");
    click("Try for a new text");
    await titled("Ein neuer");
  });

  it("shows the hint about capitals in the learner's language", async () => {
    const { services } = setup();
    open(services, { l1: "es" });
    await titled();
    click("Retell the text");
    expect(screen.getByRole("group")).toHaveAccessibleDescription(/Alt izquierdo/);
    expect(field()).toHaveAccessibleDescription(/Alt izquierdo/);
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

  it.each([
    ["the retell starts", () => click("Retell the text")],
    ["the block is finished", () => click("Finish without summary")],
    ["the block is taken away", undefined],
  ])("stops when %s", async (_when, stop) => {
    const { services } = setup();
    let signal: AbortSignal | undefined;
    services.speech = {
      ...createFakeSpeech(),
      play: (_clip, opts) => {
        signal = opts?.signal;
        return new Promise(() => {});
      },
    };
    const { unmount } = open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(signal).toBeDefined());
    if (stop) stop();
    else unmount();
    expect(signal?.aborted).toBe(true);
  });

  it.each(["Stop", "Retell the text"])("never plays a sound that was stopped while it was made (%s)", async (name) => {
    const { services } = setup();
    const made = held<{ path: string }>();
    const play = vi.fn(async () => {});
    services.speech = { ...createFakeSpeech(), synthesize: () => made.promise, play };
    open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    click(name);
    if (name === "Stop") expect(button("Listen")).toBeInTheDocument();
    await act(async () => made.release({ path: "tts/x" }));
    expect(play).not.toHaveBeenCalled();
  });

  it("does not report a failure of a sound that was stopped", async () => {
    const { services } = setup();
    let fail!: (reason: Error) => void;
    services.speech = { ...createFakeSpeech(), synthesize: () => new Promise((_ok, reject) => (fail = reject)) };
    open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    click("Stop");
    await act(async () => fail(new Error("stopped")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains how to add a missing German voice, in the learner's language", async () => {
    const { services } = setup();
    services.speech = createFakeSpeech({ state: "no-voice", help: { en: "Add a voice.", es: "Añade una voz." } });
    open(services, { l1: "es" });
    await titled();
    expect(await screen.findByText("Añade una voz.")).toHaveAttribute("lang", "es");
    expect(screen.queryByRole("button", { name: "Listen" })).not.toBeInTheDocument();
  });

  it("reads a text the voice would refuse in parts", async () => {
    const long = `${TEXT} ${"– ".repeat(1100)}`; // Dashes are no words, so the length check passes.
    const { services } = setup();
    await cache(services, "2026-01-15T09:00:00.000Z", "Lang", long);
    const speech = createFakeSpeech();
    const synthesize = vi.fn(speech.synthesize);
    services.speech = { ...speech, synthesize, play: async () => {} };
    open(services);
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(synthesize).toHaveBeenCalledTimes(3));
  });

  it("asks for no further part after Stop", async () => {
    const long = `${TEXT} ${"– ".repeat(1100)}`;
    const { services } = setup();
    await cache(services, "2026-01-15T09:00:00.000Z", "Lang", long);
    const speech = createFakeSpeech();
    const synthesize = vi.fn(speech.synthesize);
    const play = vi.fn(
      (_clip: unknown, { signal }: { signal?: AbortSignal } = {}) =>
        new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve())),
    );
    services.speech = { ...speech, synthesize, play };
    open(services);
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(play).toHaveBeenCalled());
    await act(async () => click("Stop"));
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it("asks for the sound again on every Listen, as an earlier one may be gone", async () => {
    const { services } = setup();
    const speech = createFakeSpeech();
    const synthesize = vi.fn(speech.synthesize);
    services.speech = { ...speech, synthesize };
    open(services);
    await titled();
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(speech.played).toHaveLength(1));
    fireEvent.click(await screen.findByRole("button", { name: "Listen" }));
    await waitFor(() => expect(speech.played).toHaveLength(2));
    expect(synthesize).toHaveBeenCalledTimes(2);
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

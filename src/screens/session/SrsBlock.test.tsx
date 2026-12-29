import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSublevel, listSublevels } from "@/content/curriculum";
import type { L1, Sublevel, VocabularyItem } from "@/content/types";
import { cardsFor, germanForm } from "@/engine/scheduler";
import type { Card, CardDirection } from "@/ports/card-store";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { createKnownLemmas } from "@/test/fakes/stores";
import { Session } from "../Session";
import { SrsBlock } from "./SrsBlock";
import type { Lesson, Services } from "./types";
import { SAVE_LIMIT_MS } from "./record";

const all = listSublevels().flatMap((s) => s.vocabulary);
const word = (id: string) => all.find((item) => item.id === id)!;
const wohnung = word("v-wohnung");
const bekommen = word("v-bekommen");

const base = { sublevel: "A2.2", example: { de: "Beispiel.", en: "Example.", es: "Ejemplo." } } as const;
const adjective = (lemma: string, frequencyRank: number): VocabularyItem => ({
  ...base,
  id: `t-${lemma}`,
  lemma,
  pos: "adjective",
  frequencyRank,
  translations: { en: [`${lemma} in English`], es: [`${lemma} en español`] },
});
const kalt = adjective("kalt", 5);
const laut = adjective("laut", 9);
const twelve = Array.from({ length: 12 }, (_, i) => adjective(`wort${String.fromCharCode(97 + i)}`, i + 1));

const a22 = getSublevel("A2.2");
const sublevel = (...vocabulary: VocabularyItem[]): Sublevel => ({ ...a22, vocabulary });

const PAST = "2026-01-10T09:00:00.000Z";

interface Options {
  /** Words of today's sublevel. */
  words?: VocabularyItem[];
  /** Cards already stored. */
  cards?: Card[];
  services?: Services;
  l1?: L1;
  minutes?: number;
  secondsDone?: number;
}

function cardOf(item: VocabularyItem, direction: CardDirection, more: Partial<Card> = {}): Card {
  const card = cardsFor(item, createFixedClock(PAST)).find((c) => c.direction === direction)!;
  return { ...card, ...more };
}
/** A learned card that is due. */
const dueCard = (item: VocabularyItem, direction: CardDirection = "production") =>
  cardOf(item, direction, { state: "review", stability: 5, difficulty: 5, reps: 2, lastReview: PAST });

async function show({ words = [], cards = [], services, l1 = "en", minutes = 15, secondsDone = 0 }: Options = {}) {
  const used = services ?? createFakeServices();
  if (cards.length) await used.cards.save(cards);
  const onDone = vi.fn();
  const onHold = vi.fn();
  const element = (paused: boolean) => (
    <SrsBlock
      block={{ kind: "srs", minutes, done: false }}
      plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
      sublevel={sublevel(...words)}
      l1={l1}
      services={used}
      paused={paused}
      secondsDone={secondsDone}
      onDone={onDone}
      onHold={onHold}
    />
  );
  const view = render(element(false));
  await settle();
  return { onHold, ...view, services: used, onDone, pause: (paused: boolean) => view.rerender(element(paused)) };
}

/** Lets the fakes' promises run. */
const settle = () => act(async () => {});
const button = (name: string) => screen.getByRole("button", { name });
const query = (name: string) => screen.queryByRole("button", { name });
const click = async (name: string) => {
  fireEvent.click(button(name));
  await settle();
};
const field = () => screen.getByRole<HTMLInputElement>("textbox");
/** Types and presses Enter, which in a browser submits the form. */
const answer = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.submit(field().closest("form")!);
  await settle();
};
const key = async (name: string, more: KeyboardEventInit = {}) => {
  const allowed = fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...more });
  await settle();
  return allowed;
};
const said = () => screen.getByRole("status").textContent;
const page = () => document.body.textContent!;
/** A review of a learned word, so the typing comes first. */
const reviewing = (item: VocabularyItem, options: Options = {}) =>
  show({ words: [item], cards: [dueCard(item)], ...options });
const ratings = async (services: Services) => (await services.reviews.list()).map((r) => r.rating);

describe("SrsBlock, what it shows", () => {
  it("shows due reviews first, then each new word and its recognition, then the typing", async () => {
    const speech = createFakeSpeech();
    const services = { ...createFakeServices(), speech };
    const { onDone } = await show({ words: [laut, kalt, wohnung], cards: [dueCard(wohnung)], services });

    expect(page()).toContain("1 of 7");
    expect(screen.getByText("flat, apartment")).toHaveAttribute("lang", "en");
    expect(field()).toHaveFocus();
    // Nothing that gives the word away.
    expect(screen.queryByText(wohnung.example.de)).not.toBeInTheDocument();
    expect(query("Play")).not.toBeInTheDocument();
    // New cards are saved before the learner answers them.
    expect((await services.cards.all()).filter((c) => c.state === "new")).toHaveLength(4);
    await answer("die Wohnung, die Wohnungen");
    await click("Next");

    // The more frequent word first.
    expect(page()).toContain("2 of 7: new word");
    expect(screen.getByText("kalt")).toHaveClass("text-4xl");
    expect(screen.getByText("kalt")).toHaveAttribute("lang", "de");
    expect(screen.getByText("kalt in English")).toBeInTheDocument();
    expect(screen.getByText("Beispiel.")).toHaveClass("text-2xl");
    expect(screen.getByText("Example.")).toBeInTheDocument();
    expect(button("Next")).toHaveFocus();
    expect(button("Next")).toHaveAccessibleDescription("kalt kalt in English");
    await click("Play");
    expect(speech.played).toEqual([{ path: "tts/1/kalt. Beispiel." }]);
    await click("Next");

    expect(button("Show meaning (Space)")).toHaveFocus();
    expect(button("Show meaning (Space)")).toHaveAccessibleDescription("kalt");
    expect(screen.queryByText("kalt in English")).not.toBeInTheDocument();
    await click("Show meaning (Space)");
    await key("3");
    expect(button("Next")).toHaveFocus();
    await click("Next");
    expect(screen.getByText("laut")).toBeInTheDocument();
    await click("Next");
    await click("Show meaning (Space)");
    await key("3");
    await click("Next");
    expect(screen.getByText("kalt in English")).toBeInTheDocument();
    await answer("kalt");
    await click("Next");
    await answer("laut");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledExactlyOnceWith("1 review, 0 lapses, 2 new");
  });

  it("shows a noun with article and plural", async () => {
    await show({ words: [wohnung] });
    expect(screen.getByText("die Wohnung, die Wohnungen")).toHaveAttribute("lang", "de");
  });

  it("shows the meaning and the example in Spanish", async () => {
    await show({ words: [kalt], l1: "es" });
    expect(screen.getByText("kalt en español")).toHaveAttribute("lang", "es");
    expect(screen.getByText("Ejemplo.")).toHaveAttribute("lang", "es");
  });

  it.each([
    { state: "unavailable" },
    { state: "no-voice", help: { en: "h", es: "h" } },
    { state: "needs-download", sizeMb: 1 },
  ] as const)("has no play button when speech is $state", async (status) => {
    await show({ words: [kalt], services: { ...createFakeServices(), speech: createFakeSpeech(status) } });
    expect(screen.getByText("kalt")).toBeInTheDocument();
    expect(query("Play")).not.toBeInTheDocument();
  });

  it("leads with the words that have waited longest, and makes ten new words", async () => {
    // The least frequent word was tapped yesterday.
    const tapped = cardsFor(twelve[11]!, createFixedClock("2026-01-14T09:00:00.000Z"));
    const { services } = await show({ words: twelve, cards: tapped });
    expect(screen.getByText("wortl")).toBeInTheDocument();
    expect(page()).toContain("1 of 30");
    expect((await services.cards.all()).length).toBe(20);
  });

  it("does not take a waiting word beyond the ten from the due cards", async () => {
    await show({ words: twelve, cards: twelve.flatMap((w) => cardsFor(w, createFixedClock(PAST))) });
    expect(page()).toContain("1 of 30");
  });

  it("counts the words already started today against the ten", async () => {
    const services = createFakeServices();
    const started = twelve.slice(0, 9);
    await services.cards.save(
      started.map((w) => cardOf(w, "production", { state: "learning", due: "2026-02-01T00:00:00.000Z" })),
    );
    for (const w of started) {
      await services.reviews.append({
        itemId: w.id,
        direction: "production",
        rating: "good",
        at: "2026-01-15T08:00:00.000Z",
        day: "2026-01-15",
        answeredBy: "typed",
        previousState: "new",
      });
    }
    // Two more were tapped, and only one of the three waiting words fits into today.
    await services.cards.save(twelve.slice(10).flatMap((w) => cardsFor(w, createFixedClock(PAST))));
    await show({ words: twelve, services });
    expect(screen.getByText("wortk")).toBeInTheDocument();
    expect(page()).toContain("1 of 3");
  });

  it("introduces words that waited equally long in the order of their frequency", async () => {
    await show({ words: [kalt, adjective("zahm", 1)] });
    expect(screen.getByText("zahm")).toBeInTheDocument();
  });

  it("finds the words of earlier sublevels, and passes over a card without a word", async () => {
    expect(wohnung.sublevel).toBe("A1.1");
    await show({ words: [], cards: [dueCard(adjective("weg", 1)), dueCard(wohnung)] });
    expect(page()).toContain("1 of 1");
    expect(screen.getByText("flat, apartment")).toBeInTheDocument();
  });

  it("does not introduce a word again whose other card was answered", async () => {
    await show({ words: [kalt], cards: [dueCard(kalt, "recognition"), cardOf(kalt, "production")] });
    await click("Show meaning (Space)");
    await key("3");
    await click("Next");
    expect(field()).toBeInTheDocument();
    expect(page()).toContain("2 of 2");
  });

  it("goes straight to the recognition of a word whose typing was answered", async () => {
    await show({ words: [kalt], cards: [dueCard(kalt), cardOf(kalt, "recognition")] });
    await answer("kalt");
    await click("Next");
    expect(button("Show meaning (Space)")).toBeInTheDocument();
    expect(page()).toContain("2 of 2");
  });

  it("does not let cards without a word take the places of new words", async () => {
    const gone = twelve.slice(0, 10).flatMap((w) => cardsFor(w, createFixedClock(PAST)));
    const { services } = await show({ words: [kalt], cards: gone });
    expect(screen.getByText("kalt")).toBeInTheDocument();
    expect((await services.cards.all()).some((card) => card.itemId === kalt.id)).toBe(true);
  });

  it("makes no card for a word the learner already knows", async () => {
    const services = { ...createFakeServices(), known: createKnownLemmas(["kalt"]) };
    await show({ words: [kalt, laut], services });
    expect(screen.getByText("laut")).toBeInTheDocument();
    expect((await services.cards.all()).map((card) => card.itemId)).toEqual([laut.id, laut.id]);
  });

  it("says so when nothing is due and nothing is new", async () => {
    const { onDone } = await show({ words: [] });
    expect(said()).toBe("There are no words to practise now.");
    expect(button("Finish block")).toHaveFocus();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("No words today");
  });
});

describe("SrsBlock, typing the German", () => {
  it("saves a right answer as Good and shows the word", async () => {
    const { services, onDone } = await reviewing(wohnung);
    await answer("die Wohnung, die Wohnungen");
    expect(said()).toBe("That is the word.");
    expect(screen.getByText("die Wohnung, die Wohnungen")).toHaveAttribute("lang", "de");
    expect(field()).toHaveAttribute("readonly");
    expect(await services.reviews.list()).toMatchObject([
      {
        itemId: wohnung.id,
        direction: "production",
        rating: "good",
        answeredBy: "typed",
        previousState: "review",
        day: "2026-01-15",
      },
    ]);
    expect((await services.cards.get(wohnung.id, "production"))!.reps).toBe(3);
    expect(await services.errors.list()).toEqual([]);
    // A second Enter does not answer again.
    await answer("die Wohnung, die Wohnungen");
    expect(await ratings(services)).toEqual(["good"]);
    expect(button("Finish block")).toHaveFocus();
    expect(button("Finish block")).toHaveAccessibleDescription("die Wohnung, die Wohnungen flat, apartment");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 0 lapses, 0 new");
  });

  it.each([
    ["der Wohnung, die Wohnungen", "Check the article and the ending of the noun. The right form is below."],
    ["die Wohnung", "The plural is missing or not right."],
    ["die Wohnug, die Wohnungen", "There is a small typing mistake."],
  ])("says why %s is only Hard", async (typed, why) => {
    const { services } = await reviewing(wohnung);
    await answer(typed);
    expect(said()).toBe(why);
    expect(screen.getByText("die Wohnung, die Wohnungen")).toBeInTheDocument();
    expect(await ratings(services)).toEqual(["hard"]);
  });

  it("calls a wrong answer not the word on this card, and logs the lapse", async () => {
    const { services, onDone } = await reviewing(wohnung);
    await answer("das Haus");
    expect(said()).toBe("That is not the word on this card.");
    expect(await ratings(services)).toEqual(["again"]);
    expect(await services.errors.list()).toMatchObject([{ source: "srs", itemId: wohnung.id, wrong: "das Haus" }]);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 1 lapse, 0 new");
  });

  it("takes another real word for wrong, not for a typo", async () => {
    await reviewing(kalt, { services: { ...createFakeServices(), known: createKnownLemmas(["alt"]) } });
    await answer("alt");
    expect(said()).toBe("That is not the word on this card.");
  });

  it("does not check an empty answer or punctuation, and takes ? as not knowing", async () => {
    const { services } = await reviewing(kalt);
    for (const typed of ["", "  ", ".", " - "]) await answer(typed);
    expect(await ratings(services)).toEqual([]);
    expect(said()).toBe("");
    await answer("?");
    expect(await ratings(services)).toEqual(["again"]);
  });

  it("calls another right word right, asks for the card's word and saves only that answer", async () => {
    const { services } = await reviewing(bekommen);
    await answer("erhalten");
    expect(said()).toBe("Correct: your word is right too.erhaltenThis card asks for another word: type that one.");
    expect(screen.getByText("erhalten")).toHaveAttribute("lang", "de");
    expect(await ratings(services)).toEqual([]);
    expect((await services.cards.get(bekommen.id, "production"))!.reps).toBe(2);
    expect(field()).toHaveFocus();
    expect(field()).not.toHaveAttribute("readonly");
    expect(query("Finish block")).not.toBeInTheDocument();
    await answer("bekommen");
    expect(said()).toBe("That is the word.");
    expect(await ratings(services)).toEqual(["good"]);
  });

  it("shows the learner's other noun with its article and plural", async () => {
    await reviewing(word("v-firma"));
    await answer("Unternehmen");
    expect(screen.getByText(germanForm(word("v-unternehmen")))).toHaveAttribute("lang", "de");
  });

  it("announces the same other word again when it is typed twice", async () => {
    await reviewing(bekommen);
    await answer("erhalten");
    const first = screen.getByText("erhalten");
    await answer("erhalten");
    expect(screen.getByText("erhalten")).not.toBe(first);
  });

  it("takes gern on the card for gerne as another right word", async () => {
    const { services } = await reviewing(word("v-gerne"));
    await answer("gern");
    expect(said()).toContain("your word is right too.");
    expect(screen.getByText("gern")).toBeInTheDocument();
    expect(await ratings(services)).toEqual([]);
  });

  it("accepts a noun declined like an adjective with ein, and shows its form with der", async () => {
    const { services } = await reviewing(word("v-jugendlicher"));
    await answer("ein Jugendlicher, die Jugendlichen");
    expect(said()).toBe("That is the word.");
    expect(screen.getByText("der Jugendliche, die Jugendlichen")).toHaveAttribute("lang", "de");
    expect(await ratings(services)).toEqual(["good"]);
  });

  it("says to check the ending after the article of such a noun", async () => {
    await reviewing(word("v-jugendlicher"));
    await answer("der Jugendlicher, die Jugendlichen");
    expect(said()).toContain("Check the article and the ending");
    expect(screen.getByText("der Jugendliche, die Jugendlichen")).toBeInTheDocument();
  });

  it.each([
    ["en", "Correct: that is a form of this word. Now type the basic form, as in the dictionary."],
    ["es", "Correcto: es una forma de esta palabra. Ahora escribe la forma básica, la del diccionario."],
  ] as const)("calls a form of the card's adjective right and keeps the word hidden (%s)", async (l1, text) => {
    const erste = word("v-erste");
    const { services } = await reviewing(erste, { l1 });
    await answer("erster");
    expect(said()).toBe(text);
    expect(page()).not.toContain("erste");
    expect(await ratings(services)).toEqual([]);
    expect(button("Show the word")).toBeInTheDocument();
    await answer("erste");
    expect(await ratings(services)).toEqual(["good"]);
  });

  it.each([
    ["en", "Check that the ending fits the article. The basic form is below."],
    ["es", "Revisa que la terminación concuerde con el artículo. Abajo está la forma básica."],
  ] as const)("says to check the ending after the article of an adjective (%s)", async (l1, text) => {
    await reviewing(word("v-erste"), { l1 });
    await answer("der erster");
    expect(said()).toBe(text);
  });

  it("keeps the typing message for a slip on an adjective card", async () => {
    await reviewing(word("v-erste"));
    await answer("der ersze");
    expect(said()).toBe("There is a small typing mistake.");
  });

  it("rates the card Hard when its word is shown after another right word", async () => {
    const { services, onDone } = await reviewing(bekommen);
    expect(query("Show the word")).not.toBeInTheDocument();
    await answer("erhalten");
    await click("Show the word");
    expect(said()).toContain("so this card is rated Hard. It is due again tomorrow at the latest.");
    expect(screen.getByText("bekommen")).toBeInTheDocument();
    // Typing it afterwards does not answer again.
    await answer("bekommen");
    expect(await services.reviews.list()).toMatchObject([{ rating: "hard", answeredBy: "typed" }]);
    // The fake clock is UTC+1, so tomorrow starts at 23:00 UTC.
    expect(await services.cards.get(bekommen.id, "production")).toMatchObject({
      reps: 3,
      due: "2026-01-15T23:00:00.000Z",
    });
    expect(await services.errors.list()).toEqual([]);
    expect(button("Finish block")).toHaveFocus();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 0 lapses, 0 new");
  });

  it("saves one answer when Show the word follows an answer before the screen changes", async () => {
    const { services } = await reviewing(bekommen);
    await answer("erhalten");
    const show = button("Show the word");
    fireEvent.change(field(), { target: { value: "bekommen" } });
    await act(async () => {
      fireEvent.submit(field().closest("form")!);
      fireEvent.click(show);
    });
    expect(await ratings(services)).toEqual(["good"]);
  });

  it("says in Spanish when a shown word comes back", async () => {
    await reviewing(bekommen, { l1: "es" });
    await answer("erhalten");
    await click("Show the word");
    expect(said()).toContain("Volverá a tocar mañana como muy tarde.");
  });

  it("types the German letters with the buttons and with Alt", async () => {
    await reviewing(kalt);
    const input = field();
    expect(input).toHaveAccessibleDescription(/press left Alt/);
    fireEvent.change(input, { target: { value: "Mdchen" } });
    input.setSelectionRange(1, 1);
    button("ä").focus();
    await click("ä");
    expect(input).toHaveValue("Mädchen");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "" } });
    for (const letter of ["ä", "ö", "ü", "ß"]) fireEvent.click(button(letter), { shiftKey: true });
    for (const name of ["a", "o", "u", "s"]) expect(await key(name, { altKey: true })).toBe(false);
    await key("A", { altKey: true, shiftKey: true });
    expect(input).toHaveValue("ÄÖÜßäöüßÄ");
    for (const more of [{ altKey: true, ctrlKey: true }, {}]) expect(await key("a", more)).toBe(true);
    expect(await key("x", { altKey: true })).toBe(true);
    expect(input).toHaveValue("ÄÖÜßäöüßÄ");
    await answer("kalt");
    fireEvent.keyDown(input, { key: "a", altKey: true });
    expect(input).toHaveValue("kalt");
  });

  it("does not let a held Enter key skip on", async () => {
    await reviewing(kalt);
    await answer("kalt");
    expect(fireEvent.keyDown(button("Finish block"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button("Finish block"), { key: "Enter" })).toBe(true);
  });
});

describe("SrsBlock, recognising", () => {
  const recognising = () => show({ words: [kalt], cards: [dueCard(kalt, "recognition")] });
  const meaning = () => screen.queryByText("kalt in English");

  it.each([
    ["1", "again"],
    ["2", "hard"],
    ["3", "good"],
    ["4", "easy"],
  ])("reveals with Space and rates with key %s as %s", async (name, rating) => {
    const { services } = await recognising();
    button("Show meaning (Space)").blur();
    await key(name);
    expect(await ratings(services)).toEqual([]);
    expect(meaning()).not.toBeInTheDocument();
    expect(await key(" ")).toBe(false);
    // The answer has the focus, not the page as a whole and not a button.
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toContainElement(meaning());
    await key(name);
    // Once rated, another key changes nothing.
    await key("3");
    expect(await ratings(services)).toEqual([rating]);
    expect((await services.reviews.list())[0]).toMatchObject({ answeredBy: "self" });
    expect(said()).toBe("Your rating is noted.");
  });

  it("can be rated with the buttons", async () => {
    const { services, onDone } = await recognising();
    await click("Show meaning (Space)");
    await click("Again (1)");
    expect(await ratings(services)).toEqual(["again"]);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 1 lapse, 0 new");
  });

  it("takes one rating even when two arrive before the screen changes", async () => {
    const { services } = await recognising();
    await click("Show meaning (Space)");
    await act(async () => {
      fireEvent.click(button("Good (3)"));
      fireEvent.click(button("Easy (4)"));
    });
    expect(await ratings(services)).toEqual(["good"]);
  });

  it("leaves Space to a focused button, and ignores held and modified keys", async () => {
    const { services } = await recognising();
    expect(await key(" ")).toBe(true);
    button("Show meaning (Space)").blur();
    await key(" ", { repeat: true });
    await key(" ", { ctrlKey: true });
    expect(meaning()).not.toBeInTheDocument();
    await key(" ");
    for (const more of [{ repeat: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) await key("3", more);
    expect(await ratings(services)).toEqual([]);
  });

  it("ignores the keys while paused, and goes back to where it was", async () => {
    const { services, pause } = await recognising();
    pause(true);
    button("Show meaning (Space)").blur();
    await key(" ");
    expect(meaning()).not.toBeInTheDocument();
    pause(false);
    expect(button("Show meaning (Space)")).toHaveFocus();
    await click("Show meaning (Space)");
    pause(true);
    await key("3");
    expect(await ratings(services)).toEqual([]);
  });
});

describe("SrsBlock, the minutes", () => {
  const two = { words: [kalt, laut], cards: [dueCard(kalt), dueCard(laut)], minutes: 2 };
  const timed = async (options: Options = {}) => {
    const clock = createFixedClock();
    const view = await show({ ...two, services: { ...createFakeServices(), clock }, ...options });
    return { ...view, clock };
  };
  const answerAndGoOn = async () => {
    await answer("kalt");
    await click("Next");
  };

  it("finishes the card on screen and starts no other once the time is up", async () => {
    const { clock, onDone } = await timed();
    clock.advance(121_000);
    await answerAndGoOn();
    expect(said()).toBe("The time for words is up. The cards you did not see stay for another day.");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 0 lapses, 0 new");
  });

  it("does not count the time while paused", async () => {
    const { clock, pause } = await timed();
    clock.advance(60_000);
    pause(true);
    clock.advance(600_000);
    pause(false);
    clock.advance(59_000);
    await answerAndGoOn();
    expect(field()).toBeInTheDocument();
    expect(page()).toContain("2 of 2");
  });

  it("adds the time of an earlier run, and keeps the time before a pause", async () => {
    const { clock, pause } = await timed({ secondsDone: 60 });
    clock.advance(30_000);
    pause(true);
    pause(false);
    clock.advance(31_000);
    await answerAndGoOn();
    expect(said()).toContain("The time for words is up.");
  });

  it("shows no card when the time was used up before", async () => {
    await timed({ secondsDone: 120 });
    expect(said()).toContain("The time for words is up.");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

/** Services where one save step fails until `mend` is called, counting what each step stored. */
function failing(step: "answer" | "errors") {
  const services = createFakeServices();
  let broken = false;
  const calls = { answer: 0, errors: 0 };
  const guard =
    <A extends unknown[], R>(name: typeof step, run: (...a: A) => Promise<R>) =>
    async (...a: A) => {
      if (broken && name === step) throw new Error(`${name} is locked`);
      calls[name]++;
      return run(...a);
    };
  // The card and its review are one step.
  services.reviews.appendWithCard = guard("answer", services.reviews.appendWithCard);
  services.errors.add = guard("errors", services.errors.add);
  return { services, calls, start: () => (broken = true), mend: () => (broken = false) };
}

describe("SrsBlock, when storage fails", () => {
  it.each(["answer", "errors"] as const)("says that %s failed, and saves each step once", async (step) => {
    const said = step === "answer" ? "Your answer could not be saved." : "Your answer is only partly saved.";
    const store = failing(step);
    const { services, onDone } = await reviewing(wohnung, { services: store.services });
    store.start();
    await answer("das Haus");
    expect(screen.getByRole("alert")).toHaveTextContent(said);
    expect(screen.getByRole("alert")).toHaveTextContent(`${step} is locked`);
    expect(button("Try again")).toHaveFocus();
    expect(query("Finish block")).not.toBeInTheDocument();
    await click("Try again");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    store.mend();
    await click("Try again");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(store.calls).toEqual({ answer: 1, errors: 1 });
    expect(await ratings(services)).toEqual(["again"]);
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 1 lapse, 0 new");
  });

  it("can go on without saving, and does not count that answer or bring it back", async () => {
    const store = failing("answer");
    const { onDone, unmount } = await show({
      words: [kalt, laut],
      cards: [dueCard(kalt), dueCard(laut)],
      services: store.services,
    });
    store.start();
    await answer("kalt");
    await click("Go on without saving");
    expect(page()).toContain("2 of 2");
    store.mend();
    await answer("laut");
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 review, 0 lapses, 0 new");
    unmount();
    await show({ words: [kalt], services: store.services });
    expect(await ratings(store.services)).toEqual(["good"]);
  });

  it("counts an answer of which something is saved before errors failed", async () => {
    const store = failing("errors");
    const { onDone } = await reviewing(wohnung, { services: store.services });
    store.start();
    await answer("das Haus");
    expect(query("Go on without saving")).not.toBeInTheDocument();
    await click("Go on without the rest");
    expect(onDone).toHaveBeenCalledWith("1 review, 1 lapse, 0 new");
  });

  it("does not count an answer of which nothing is saved", async () => {
    const store = failing("answer");
    const { onDone } = await reviewing(wohnung, { services: store.services });
    store.start();
    await answer("das Haus");
    expect(query("Go on without the rest")).not.toBeInTheDocument();
    await click("Go on without saving");
    expect(onDone).toHaveBeenCalledWith("0 reviews, 0 lapses, 0 new");
  });

  it("keeps the shown word's rating through a pause, a failed save and leaving", async () => {
    const store = failing("answer");
    const first = await reviewing(bekommen, { services: store.services });
    await answer("erhalten");
    first.pause(true);
    first.pause(false);
    store.start();
    await click("Show the word");
    expect(screen.getByRole("alert")).toHaveTextContent("could not be saved");
    first.unmount();
    store.mend();
    await show({ words: [bekommen], services: store.services });
    expect(await ratings(store.services)).toEqual(["hard"]);
    expect(said()).toBe("There are no words to practise now.");
  });

  it("forgets an answer that was given up at once", async () => {
    const store = failing("answer");
    const first = await show({
      words: [kalt, laut],
      cards: [dueCard(kalt), dueCard(laut)],
      services: store.services,
    });
    store.start();
    await answer("kalt");
    await click("Go on without saving");
    first.unmount();
    store.mend();
    await show({ words: [kalt, laut], services: store.services });
    expect(await ratings(store.services)).toEqual([]);
  });

  it("saves an answer left unsaved when the block is opened again", async () => {
    const store = failing("answer");
    const first = await reviewing(kalt, { services: store.services });
    store.start();
    await answer("kalt");
    first.unmount();
    store.mend();
    await show({ words: [kalt], services: store.services });
    expect(await ratings(store.services)).toEqual(["good"]);
    expect(said()).toBe("There are no words to practise now.");
  });

  it("says when the old answer still cannot be saved, and can try again or go on", async () => {
    const store = failing("answer");
    const first = await reviewing(kalt, { services: store.services });
    store.start();
    await answer("kalt");
    first.unmount();
    await show({ words: [kalt, laut], services: store.services });
    expect(screen.getByRole("alert")).toHaveTextContent("An answer you gave before is still not completely saved.");
    expect(button("Try again")).toHaveFocus();
    await click("Try again");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await click("Go on without it");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Nothing of the old answer was stored, so its card is asked again, with the other one.
    expect(page()).toContain("kalt in English");
  });

  it("waits for a save still running when the block is opened again", async () => {
    const services = createFakeServices();
    let release = () => {};
    const gate = new Promise<void>((done) => (release = done));
    const append = services.reviews.appendWithCard;
    await services.cards.save([dueCard(kalt)]);
    services.reviews.appendWithCard = async (card, review) => {
      await gate;
      await append(card, review);
    };
    const first = await show({ words: [kalt], services });
    await answer("kalt");
    expect(query("Finish block")).not.toBeInTheDocument();
    first.unmount();
    await show({ words: [kalt], services });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    release();
    await settle();
    expect(said()).toBe("There are no words to practise now.");
    expect(await ratings(services)).toEqual(["good"]);
  });

  it("does not speak of an old answer once it is saved", async () => {
    const services = createFakeServices();
    const first = await reviewing(kalt, { services });
    await answer("kalt");
    first.unmount();
    services.cards.all = () => Promise.reject(new Error("database is locked"));
    await show({ words: [kalt], services });
    expect(screen.getByRole("alert")).toHaveTextContent("Your words could not be loaded.");
    expect(query("Go on without it")).not.toBeInTheDocument();
  });

  it("says when the words cannot be loaded, and can try again", async () => {
    const services = createFakeServices();
    const list = services.cards.all;
    services.cards.all = () => Promise.reject(new Error("database is locked"));
    const { onDone } = await show({ words: [kalt], services });
    expect(screen.getByRole("alert")).toHaveTextContent("Your words could not be loaded.");
    expect(screen.getByRole("alert")).toHaveTextContent("database is locked");
    expect(query("Go on without it")).not.toBeInTheDocument();
    expect(button("Try again")).toHaveFocus();
    await click("Finish block");
    expect(onDone).toHaveBeenCalledWith("Words skipped");
    services.cards.all = list;
    await click("Try again");
    expect(screen.getByText("kalt")).toBeInTheDocument();
  });

  it("says so in Spanish", async () => {
    const store = failing("answer");
    await reviewing(kalt, { services: store.services, l1: "es" });
    store.start();
    await answer("kalt");
    expect(screen.getByText(/No se ha podido guardar/)).toHaveAttribute("lang", "es");
    expect(screen.getByText("Esa es la palabra.")).toBeInTheDocument();
  });

  it("can be skipped while it is loading", async () => {
    const services = createFakeServices();
    services.cards.all = () => new Promise(() => {});
    const { onDone } = await show({ services });
    expect(said()).toBe("Getting your words.");
    await click("Skip words");
    expect(onDone).toHaveBeenCalledWith("Words skipped");
  });
});

describe("SrsBlock, sound", () => {
  /** A voice whose playing goes on until it is stopped. */
  function playing() {
    const speech = createFakeSpeech();
    const signals: AbortSignal[] = [];
    speech.play = async (_clip, opts) => {
      signals.push(opts!.signal!);
      await new Promise(() => {});
    };
    return { services: { ...createFakeServices(), speech }, signals };
  }

  it.each(["pause", "next", "leave"])("stops at %s", async (how) => {
    const { services, signals } = playing();
    const view = await show({ words: [kalt], services });
    await click("Play");
    expect(signals[0]!.aborted).toBe(false);
    if (how === "pause") view.pause(true);
    else if (how === "next") await click("Next");
    else view.unmount();
    expect(signals[0]!.aborted).toBe(true);
  });

  it("says when the word could not be played", async () => {
    const speech = createFakeSpeech();
    speech.synthesize = () => Promise.reject(new Error("no sound"));
    await show({ words: [kalt], services: { ...createFakeServices(), speech } });
    await click("Play");
    expect(screen.getByRole("alert")).toHaveTextContent("The word could not be played.");
    await click("Next");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("SrsBlock in the session", () => {
  it("pauses, resumes where it was and can be left", async () => {
    const services = createFakeServices();
    await services.cards.save([dueCard(kalt)]);
    const lesson: Lesson = {
      plan: {
        day: "2026-01-15",
        sublevelId: "A2.2",
        lessonIndex: 1,
        themeId: "theme",
        blocks: [{ kind: "srs", minutes: 15, done: false }],
      },
      sublevel: sublevel(kalt),
      grammar: a22.grammar[0]!,
      earlierGrammar: [],
      seed: 7,
      l1: "en",
      shadowLines: [],
    };
    const onExit = vi.fn();
    render(<Session lesson={lesson} services={services} onExit={onExit} />);
    await settle();
    fireEvent.change(field(), { target: { value: "ka" } });
    await key("Escape");
    await click("Resume");
    expect(field()).toHaveValue("ka");
    expect(field()).toHaveFocus();
    await answer("kalt");
    await key("Escape");
    await click("Leave session");
    expect(onExit).toHaveBeenCalled();
    expect(await ratings(services)).toEqual(["good"]);
  });
});

describe("SrsBlock, when a save does not return", () => {
  const limit = () => act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS));
  afterEach(() => vi.useRealTimers());

  it("says so after the limit, and logs the review once when it arrives late", async () => {
    const services = createFakeServices();
    const store = services.reviews.appendWithCard;
    let arrive = () => {};
    services.reviews.appendWithCard = vi.fn(
      (card, review) => new Promise<void>((resolve) => (arrive = () => void store(card, review).then(resolve))),
    );
    await reviewing(wohnung, { services });
    vi.useFakeTimers();
    await answer("das Haus");
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether your answer was saved");
    expect(button("Go on without waiting")).toBeInTheDocument();
    await click("Try again");
    await act(async () => arrive());
    await limit();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(services.reviews.appendWithCard).toHaveBeenCalledTimes(1);
    expect(await ratings(services)).toEqual(["again"]);
  });

  it.each([
    ["the answer", "answer", "whether your answer was saved", "whether an answer you gave before was saved"],
    ["the note about a mistake", "errors", "Your answer is saved.", "An answer you gave before is saved."],
  ] as const)("says what is not known about %s, also at the next word block", async (_name, step, now, later) => {
    const services = createFakeServices();
    if (step === "answer") services.reviews.appendWithCard = () => new Promise<never>(() => {});
    else services.errors.add = () => new Promise<never>(() => {});
    const view = await reviewing(wohnung, { services });
    vi.useFakeTimers();
    await answer("das Haus");
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent(now);
    view.unmount();
    await show({ words: [wohnung], services });
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent(later);
  });
});

describe("SrsBlock, when words were answered later than the computer's date", () => {
  // The fake clock stands on 15 Jan 2026.
  const ahead = (more: Partial<Card> = {}) => ({
    ...dueCard(wohnung),
    due: "2028-01-15T09:00:00.000Z",
    lastReview: "2027-01-15T09:00:00.000Z",
    ...more,
  });
  const asked = () => query("Go on anyway") !== null;
  async function stored(card: Card) {
    const services = createFakeServices();
    await services.cards.save([card]);
    return services;
  }
  /** The block again; `services` itself for the same start of the app, a copy for the next. */
  async function again(services: Services) {
    cleanup();
    await show({ words: [wohnung], services });
  }

  it.each([
    ["en", "If it was wrong before and is right now, just go on"],
    ["es", "Si estuvo mal antes y ahora está bien, sigue sin más"],
  ] as const)("asks in %s about the date before anything is saved, and goes on on request", async (l1, line) => {
    const services = await stored(ahead());
    const addNew = vi.spyOn(services.cards, "addNew");
    await show({ words: [wohnung, bekommen], services, l1 });
    expect(screen.getByRole("alert")).toHaveTextContent(line);
    expect(button("Go on anyway")).toHaveFocus();
    expect(addNew).not.toHaveBeenCalled();

    await click("Go on anyway");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(page()).toContain("1 of ");
  });

  it("counts no time while it asks, so a date corrected by days still leaves the whole block", async () => {
    const clock = createFixedClock();
    const services = { ...createFakeServices(), clock };
    await services.cards.save([ahead()]);
    const { onHold } = await show({ words: [wohnung], services });
    // The session counts its own time and has to stop it too.
    expect(onHold.mock.calls).toEqual([[true]]);
    clock.advance(2 * 24 * 60 * 60_000);
    await click("Go on anyway");
    expect(onHold.mock.calls).toEqual([[true], [false]]);
    expect(page()).toContain("1 of ");
    expect(query("Finish block")).toBeNull();
  });

  it("opens the block when the check itself fails", async () => {
    const services = await stored(ahead());
    vi.spyOn(services.cards, "due").mockRejectedValueOnce(new Error("database is locked"));
    await show({ words: [wohnung], services });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(page()).toContain("1 of ");
  });

  it("does not ask again in the same run of the app", async () => {
    const services = await stored(ahead());
    await show({ words: [wohnung], services });
    await click("Go on anyway");
    await again(services);
    expect(asked()).toBe(false);
    await again({ ...services });
    expect(asked()).toBe(true);
  });

  it("asks no more, also after a restart, once those words are answered", async () => {
    const services = await stored(ahead());
    await show({ words: [wohnung], services });
    await click("Go on anyway");
    await answer(germanForm(wohnung));
    await again({ ...services });
    expect(asked()).toBe(false);
  });

  it.each([
    ["the card is suspended", { suspended: true }],
    ["the last answer is not more than a day ahead", { lastReview: "2026-01-16T08:00:00.000Z" }],
    ["the card has no word in the course", { itemId: "v-gone" }],
  ])("does not ask when %s", async (_name, more) => {
    await show({ words: [wohnung], services: await stored(ahead(more)) });
    expect(asked()).toBe(false);
  });
});

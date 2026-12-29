// Lesson 1 end to end (#41): the app as main.tsx builds it, under StrictMode. It runs twice, with
// fakes at the ports and with the real composition on an in-memory database, because fakes would
// hide a wrong connection between the parts. No test calls a provider.
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createLemmaSource } from "@/adapters/lemma-tables";
import { createPronunciationSource } from "@/adapters/pronunciation-table";
import { createTestDb } from "@/adapters/sqlite/test-db";
import App from "@/App";
import { loadLesson } from "@/screens/session/loadLesson";
import { settled } from "@/screens/session/record";
import type { Services } from "@/screens/session/types";
import { createFakeGrammarCheck } from "@/test/fakes/grammar-check";
import { createFixedClock, type FixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createFakeSpeech } from "@/test/fakes/speech";
import { createServices } from "./services";
import { ServicesContext } from "./ServicesContext";

// Written for this test: every word is taught before A2.2 or is too common to matter.
const TEXT = `Ich wohne im Wohnheim. Meine Küche ist klein, aber ich habe einen Balkon. Heute habe ich
Fieber und Halsschmerzen. Ich rufe in der Praxis an und bekomme einen Termin beim Arzt. Dann gehe ich
in die Apotheke. Morgen schreibe ich eine Klausur an der Universität, und der Dozent wartet. Im Urlaub
packe ich meinen Koffer und fahre ans Meer.`;
const REPLY = { title: "Ein Tag im Wohnheim", text: TEXT };
const WRITTEN = "Ich muss den Termin verschieben, weil ich habe eine Prüfung. Bitte gib mir ein neue Termin.";
const coach = (wrong: string, right: string) => ({ wrong, right, tag: "word-order" as const, hint: "h", rule: "r" });
const ERRORS = [coach("ich habe eine Prüfung", "ich eine Prüfung habe"), coach("gib mir", "geben Sie mir"), coach("ein neue", "einen neuen")];
const TOOL = ["Ich", "muss", "den", "Bitte"].map((word) => ({
  offset: WRITTEN.indexOf(word),
  length: word.length,
  message: "m",
  replacements: ["x"],
  ruleId: "R",
  categoryId: "GRAMMAR",
}));

/** The first 5 examples of the first grammar point of A2.2. */
const OFFLINE_LINES = [
  "Ich gehe zur Bank, weil ich ein Konto brauche.",
  "Ich rufe die Hausverwaltung an, weil die Heizung nicht funktioniert.",
  "Ich brauche einen Termin, weil mein Visum bald abläuft.",
  "Ich kann den Antrag heute nicht abgeben, weil ich meinen Pass vergessen habe.",
  "Er bleibt zu Hause, weil er ein Paket annehmen muss.",
];

interface World {
  services: Services;
  clock: FixedClock;
  /** How often the AI was asked, by role. */
  asked: { generator: number; coach: number };
  /** Synthesised texts. */
  spoken: string[];
  /** A second app on the same stored data, as after closing and opening. */
  reopen(): Services;
  commands: Set<string>;
}

interface Options {
  /** No key and no connection. */
  offline?: boolean;
  noVoice?: boolean;
}

function fakeWorld({ offline = false, noVoice = false }: Options = {}): World {
  const clock = createFixedClock();
  const asked = { generator: 0, coach: 0 };
  const spoken: string[] = [];
  const speech = createFakeSpeech(noVoice ? { state: "no-voice", help: { en: "Add a voice.", es: "Añade una voz." } } : undefined);
  const synthesize = speech.synthesize;
  speech.synthesize = (text, speed) => {
    spoken.push(text);
    return synthesize(text, speed);
  };
  const base = createFakeServices();
  const services: Services = {
    ...base,
    clock,
    speech,
    lemmas: createLemmaSource(),
    pronunciations: createPronunciationSource(),
    grammarCheck: offline ? { check: () => Promise.reject(new Error("no network")) } : createFakeGrammarCheck(TOOL),
    ai: {
      ...base.ai,
      complete: (async (role: "generator" | "coach") => {
        if (offline) throw Object.assign(new Error("no key"), { kind: "no-key" });
        asked[role]++;
        const output = role === "generator" ? REPLY : { errors: ERRORS };
        return { output, model: "fake-model", promptVersion: "1" };
      }) as Services["ai"]["complete"],
    },
  };
  return { services, clock, asked, spoken, reopen: () => ({ ...services }), commands: new Set() };
}

/** The real stores and adapters; only the Rust side and the database file are stood in for. */
function sqliteWorld({ offline = false, noVoice = false }: Options = {}): World {
  const clock = createFixedClock();
  const { db } = createTestDb();
  const asked = { generator: 0, coach: 0 };
  const spoken: string[] = [];
  const commands = new Set<string>();
  const invoke = (async (command: string, args: Record<string, string>) => {
    commands.add(command);
    switch (command) {
      case "ai_request": {
        if (offline) throw { kind: "no_key" };
        const role = args.body!.includes("allowedWords") ? "generator" : "coach";
        asked[role]++;
        const content = JSON.stringify(role === "generator" ? REPLY : { errors: ERRORS });
        return { status: 200, body: JSON.stringify({ choices: [{ message: { content } }] }) };
      }
      case "grammar_check":
        if (offline) throw { kind: "network" };
        return JSON.stringify({
          matches: TOOL.map((m) => ({
            offset: m.offset,
            length: m.length,
            message: m.message,
            replacements: [{ value: "x" }],
            rule: { id: m.ruleId, category: { id: m.categoryId } },
          })),
        });
      case "voice_status":
        return noVoice ? "no_voice" : "ready";
      case "synthesize_speech":
        spoken.push(args.text!);
        return new ArrayBuffer(8);
      case "get_provider":
        return null;
      case "has_api_key":
        return false;
      default:
        return undefined;
    }
  }) as unknown as NonNullable<Parameters<typeof createServices>[0]>["invoke"];
  const open = () => createServices({ db, invoke, clock });
  return { services: open(), clock, asked, spoken, reopen: open, commands };
}

beforeAll(() => {
  // jsdom plays no sound.
  URL.createObjectURL = () => "blob:sound";
  URL.revokeObjectURL = () => {};
  vi.stubGlobal(
    "Audio",
    class {
      onended?: () => void;
      pause() {}
      async play() {
        setTimeout(() => this.onended?.());
      }
    },
  );
});
afterEach(cleanup);

const open = (services: Services) =>
  render(
    <StrictMode>
      <ServicesContext value={services}>
        <App />
      </ServicesContext>
    </StrictMode>,
  );

const SLOW = { timeout: 20_000 };
const button = (name: string | RegExp) => screen.findByRole("button", { name }, SLOW);
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const atBlock = (title: string) => waitFor(() => expect(heading()).toBe(title), SLOW);

/** Time on the block: a minute at a time, so that it does not look like a sleeping computer. */
async function spend(world: World, minutes: number) {
  // The stopwatch starts in an effect, which may still be queued when the block is first on screen.
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
  for (let i = 0; i < minutes; i++) {
    world.clock.advance(60_000);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  }
}

/** Answers cards until `stop` cards have been answered or the block's summary is shown. */
async function words(stop = Infinity) {
  for (let answered = 0; answered < stop; ) {
    const next = await waitFor(() => {
      const found =
        screen.queryByRole("button", { name: "Continue" }) ??
        screen.queryByRole("button", { name: /^(Next|Finish block|Show meaning \(Space\)|Good \(3\))$/ }) ??
        screen.queryByRole<HTMLInputElement>("textbox", { name: "The German word" });
      if (!found || (found instanceof HTMLInputElement && found.readOnly)) throw new Error("not ready");
      return found;
    }, SLOW);
    if (next.textContent === "Continue") return;
    if (next instanceof HTMLInputElement) {
      // "I don't know" is an answer, and needs no knowledge of the word.
      fireEvent.change(next, { target: { value: "?" } });
      fireEvent.submit(next.closest("form")!);
      answered++;
    } else {
      fireEvent.click(next);
      if (next.textContent === "Good (3)") answered++;
    }
    await act(async () => {});
  }
}

/** Returns the number of drills. */
async function grammar() {
  await press("Start drills");
  const total = Number(/Drill 1 of (\d+)/.exec(screen.getByText(/^Drill 1 of/).textContent!)![1]);
  for (let i = 0; i < total; i++) {
    const fields = screen.getAllByRole("textbox");
    for (const field of fields) fireEvent.change(field, { target: { value: "?" } });
    fireEvent.submit(fields[0]!.closest("form")!);
    await press(i === total - 1 ? "Finish block" : "Next drill");
  }
  return total;
}

async function toWriting(world: World) {
  await press("Start");
  await atBlock("Words");
  await spend(world, 2);
  await words();
  await press("Continue");
  await atBlock("Grammar");
  expect(screen.getByText(/'weil' means 'because'/)).toBeInTheDocument();
  await spend(world, 4);
  const drills = await grammar();
  await press("Continue");
  return drills;
}

const part = (name: string) => screen.findByRole("heading", { level: 2, name }, SLOW);

/** The retell, offered when today has a text, then the conversation of day 1. */
async function afterShadowing({ retell }: { retell: boolean }) {
  if (retell) {
    await part("Retell the text");
    await press("Go to the conversation");
  }
  await part("Conversation");
  await press("Finish block");
}

/** The whole speaking block of a day with a text, without saying anything. */
async function speak() {
  await atBlock("Speaking");
  for (let line = 1; line <= 5; line++) await press(line === 5 ? "Finish shadowing (Enter)" : "Next line (Enter)");
  await afterShadowing({ retell: true });
}

describe.each([
  ["fakes at the ports", fakeWorld],
  ["the real stores on SQLite", sqliteWorld],
])("lesson 1 with %s", { timeout: 90_000 }, (_name, build) => {
  it("runs from Today through all five blocks and counts their time", async () => {
    const world = build();
    const { services, clock } = world;
    open(services);
    await button("Start");
    const bar = () => screen.getByRole("progressbar", { name: "Hours done in this sublevel" }).firstElementChild;
    const before = bar()!.getAttribute("style");

    const drills = await toWriting(world);
    expect(drills).toBeGreaterThanOrEqual(8);
    expect(drills).toBeLessThanOrEqual(12);
    const cards = await services.cards.all();
    expect(new Set(cards.map((c) => c.itemId)).size).toBe(10);
    expect(cards).toHaveLength(20);

    await atBlock("Reading");
    await screen.findByRole("heading", { name: REPLY.title }, SLOW);
    await spend(world, 2);
    const [text] = await services.texts.list({ sublevelId: "A2.2" });
    expect(text!.coverage).toBeGreaterThanOrEqual(0.95);
    expect(text!.grammarPointId).toBe("g-subordinate-weil");
    await press("Finish without summary");
    await press("Continue");

    await atBlock("Speaking");
    expect(screen.getByText("Line 1 of 5")).toBeInTheDocument();
    await spend(world, 2);
    for (let line = 1; line <= 5; line++) {
      await press("Listen (Space)");
      await waitFor(() => expect(world.spoken).toHaveLength(line));
      await press(line === 5 ? "Finish shadowing (Enter)" : "Next line (Enter)");
    }
    await afterShadowing({ retell: true });
    await press("Continue");

    await atBlock("Writing");
    expect(screen.getByText(/Termin/, { selector: "#write-instructions" })).toBeInTheDocument();
    await spend(world, 2);
    fireEvent.change(screen.getByRole("textbox", { name: "Your text" }), { target: { value: WRITTEN } });
    await press(/^Submit/);
    await screen.findByRole("heading", { name: "Feedback" }, SLOW);
    const feedback = screen.getByRole("region", { name: "Feedback" });
    expect(within(feedback).getAllByRole("listitem").length).toBeLessThanOrEqual(3);
    expect(world.asked).toEqual({ generator: 1, coach: 1 });
    await press("Finish block");
    await press("Continue");

    await atBlock("Session done");
    await press("Back to Today");
    expect(await screen.findByText("Today's session is done.", {}, SLOW)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start|Resume/ })).not.toBeInTheDocument();
    await waitFor(() => expect(bar()!.getAttribute("style")).not.toBe(before), SLOW);

    const entries = await services.ledger.list();
    expect(entries.map((e) => [e.skill, e.seconds, e.sublevelId])).toEqual([
      ["srs", 120, "A2.2"],
      ["grammar", 240, "A2.2"],
      ["input", 120, "A2.2"],
      ["speaking", 120, "A2.2"],
      ["writing", 120, "A2.2"],
    ]);

    // The next day is lesson 2, with the next point.
    clock.advance(24 * 60 * 60_000);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await button("Start");
    const next = await loadLesson(services);
    expect([next.plan.lessonIndex, next.grammar?.id]).toEqual([2, "g-subordinate-dass"]);
  });

  it.each([
    ["a German voice", false],
    ["no German voice", true],
  ])("goes through day 1 without a key or a connection, with %s", async (_, noVoice) => {
    const world = build({ offline: true, noVoice });
    const { services } = world;
    open(services);
    await toWriting(world);

    await atBlock("Reading");
    await screen.findByRole("button", { name: "Try again" }, SLOW);
    expect(document.body).toHaveTextContent("No key for an AI provider is saved, so no new text can be made.");
    await spend(world, 2);
    await press("Finish block");
    await press("Continue");
    await atBlock("Speaking");
    expect(screen.getByText("Today's lines are example sentences from your lessons.")).toBeInTheDocument();
    await spend(world, 2);
    const heard: (string | null)[] = [];
    for (let line = 1; line <= 5; line++) {
      expect(screen.getByText(`Line ${line} of 5`)).toBeInTheDocument();
      heard.push(document.querySelector('p[lang="de"]')!.textContent);
      if (noVoice) {
        await waitFor(() => expect(document.body).toHaveTextContent("There is no model audio."));
        expect(screen.queryByRole("button", { name: "Listen (Space)" })).not.toBeInTheDocument();
      } else {
        await press("Listen (Space)");
        await waitFor(() => expect(world.spoken).toHaveLength(line));
      }
      await press(line === 5 ? "Finish shadowing (Enter)" : "Next line (Enter)");
    }
    await afterShadowing({ retell: false });
    expect(heard).toEqual(OFFLINE_LINES);
    expect(world.spoken).toEqual(noVoice ? [] : OFFLINE_LINES);
    await press("Continue");
    await atBlock("Writing");
    await spend(world, 2);
    fireEvent.change(screen.getByRole("textbox", { name: "Your text" }), { target: { value: WRITTEN } });
    await press(/^Submit/);
    await waitFor(
      () => expect(document.body).toHaveTextContent("No key is saved for the AI provider. Add it in Settings."),
      SLOW,
    );
    await press("Finish block");
    await press("Continue");
    await atBlock("Session done");
    await settled(services);
    // Reading could do nothing, so no time is counted for it.
    expect((await services.ledger.list()).map((e) => e.skill)).toEqual(["srs", "grammar", "speaking", "writing"]);
  });

  it("resumes at the same block after leaving and after closing, with the same words", async () => {
    const world = build();
    const first = open(world.services);
    await press("Start");
    await atBlock("Words");
    await spend(world, 1);
    await words(3);
    await press("Pause (Esc)");
    await press("Leave session");
    // Stopped inside block 1.
    await press("Resume");
    await atBlock("Words");
    await words();
    expect(await world.services.cards.all()).toHaveLength(20);
    await press("Continue");
    await atBlock("Grammar");
    // Leaving and coming back in a later block shows the lesson as it is now, not as it was.
    await press("Pause (Esc)");
    await press("Leave session");
    await press("Resume");
    await atBlock("Grammar");
    await spend(world, 2);
    await settled(world.services);
    // Closing the window runs nothing. So the app is only taken off the page, not unmounted: no
    // cleanup saves anything for it, and what resumes is what was saved while it ran.
    first.container.remove();

    const again = world.reopen();
    open(again);
    await press("Resume");
    await atBlock("Grammar");
    expect(screen.getByText(/Block 2 of 5/)).toBeInTheDocument();
    expect((await again.settings.get("sessionProgress"))?.secondsDone).toBe(120);
    // The visit that was cut off is booked on the next start.
    expect((await again.ledger.list()).filter((e) => e.skill === "grammar").map((e) => e.seconds)).toEqual([120]);
  });

  it("loses neither the text, the hints nor the time when the window is closed while writing", async () => {
    const world = build();
    const first = open(world.services);
    await toWriting(world);
    await atBlock("Reading");
    await press("Finish without summary");
    await press("Continue");
    await speak();
    await press("Continue");
    await atBlock("Writing");
    await spend(world, 2);
    const box = () => screen.getByRole("textbox", { name: "Your text" });
    fireEvent.change(box(), { target: { value: WRITTEN } });
    await press(/^Submit/);
    await screen.findByRole("heading", { name: "Feedback" }, SLOW);
    const logged = (await world.services.errors.list()).length;
    // Typed after the check, and never submitted.
    fireEvent.change(box(), { target: { value: `${WRITTEN} Danke.` } });
    await act(() => new Promise<void>((done) => setTimeout(done, 20)));
    await settled(world.services);
    first.container.remove();

    const again = world.reopen();
    open(again);
    await press("Resume");
    await waitFor(() => expect(box()).toHaveValue(`${WRITTEN} Danke.`), SLOW);
    expect(screen.getByRole("heading", { name: "Feedback" })).toBeInTheDocument();
    expect(await again.errors.list()).toHaveLength(logged);
    expect((await again.attempts.list()).map((a) => a.response)).toContain(`${WRITTEN} Danke.`);
    expect((await again.ledger.list()).filter((e) => e.skill === "writing").map((e) => e.seconds)).toEqual([120]);

    await press("Finish block");
    await press("Continue");
    await atBlock("Session done");
    const done = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(done.map((item) => item.textContent!.split(":")[0])).toEqual(["Words", "Grammar", "Reading", "Speaking", "Writing"]);
    expect(done[0]).toHaveTextContent(/Words: \d+ reviews/);
    // The line is about the text submitted last, which was checked.
    expect(done[4]).toHaveTextContent(/Writing: \d+ words, \d corrections?/);
  });

  it("brings the written text back after leaving the writing block", async () => {
    const world = build();
    open(world.services);
    await toWriting(world);
    await atBlock("Reading");
    await press("Finish without summary");
    await press("Continue");
    await speak();
    await press("Continue");
    await atBlock("Writing");
    fireEvent.change(screen.getByRole("textbox", { name: "Your text" }), { target: { value: WRITTEN } });
    await press("Pause (Esc)");
    await press("Leave session");
    await press("Resume");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Your text" })).toHaveValue(WRITTEN), SLOW);
    expect(await world.services.attempts.list()).toHaveLength(1);
  });
});

describe("offline mode", () => {
  it("sends nothing to the provider or to LanguageTool, with a key and a connection", { timeout: 90_000 }, async () => {
    const world = sqliteWorld();
    await world.services.settings.set("offlineMode", true);
    open(world.services);
    await toWriting(world);
    await atBlock("Reading");
    await press("Finish block");
    await press("Continue");
    await atBlock("Speaking");
    expect(await screen.findByText(/there is no conversation today/, {}, SLOW)).toBeInTheDocument();
    for (let line = 1; line <= 5; line++) await press(line === 5 ? "Finish block (Enter)" : "Next line (Enter)");
    await press("Continue");
    await atBlock("Writing");
    fireEvent.change(screen.getByRole("textbox", { name: "Your text" }), { target: { value: WRITTEN } });
    await press(/^Submit/);
    await screen.findByText(/Your text was not checked/, {}, SLOW);
    expect([...world.commands].filter((c) => c === "ai_request" || c === "grammar_check")).toEqual([]);
  });
});

describe("a key save that fails after leaving Settings", () => {
  it("is said on the screen the learner is on", async () => {
    const world = fakeWorld();
    let fail = () => {};
    world.services.provider.saveKey = () => new Promise((_, reject) => (fail = () => reject(new Error("locked"))));
    open(world.services);
    await press("Settings");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save provider" })).toBeEnabled(), SLOW);
    await press("Save provider");
    const field = () => screen.getByLabelText(/^API key/);
    await waitFor(() => expect(field()).toBeEnabled(), SLOW);
    fireEvent.change(field(), { target: { value: "not-a-real-key" } });
    await press("Save key");
    await press("Today");
    await act(async () => fail());
    expect(await screen.findByText("Your API key was not saved. Open Settings to try again.", {}, SLOW)).toBeInTheDocument();
  });
});

describe("moving between screens", () => {
  it("shows no earlier lesson while the new one is being built", async () => {
    const world = fakeWorld();
    const get = world.services.settings.get;
    const next: { held?: Promise<void> } = {};
    let release = () => {};
    world.services.settings.get = async (key) => {
      if (key === "currentSublevelId") await next.held;
      return get(key);
    };
    open(world.services);
    await button("Start");
    next.held = new Promise<void>((resolve) => (release = resolve));
    await press("Path");
    await press("Today");
    // Long enough for Today to have read its own data, so that only the lesson is missing.
    await act(() => new Promise<void>((done) => setTimeout(done, 20)));
    expect(screen.getByRole("status")).toHaveTextContent("Loading today's session…");
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
    release();
    await button("Start");
  });
});

describe("when the database fails", () => {
  it("says so on Today and offers another try", async () => {
    const world = fakeWorld();
    const get = world.services.settings.get;
    let broken = true;
    world.services.settings.get = (key) =>
      broken && key === "currentSublevelId" ? Promise.reject(new Error("database is locked")) : get(key);
    open(world.services);
    expect(await screen.findByRole("alert", {}, SLOW)).toHaveTextContent("database is locked");
    broken = false;
    await press("Try again");
    await button("Start");
  });

  it("says that progress was not saved, and lets the session go on", async () => {
    const world = fakeWorld();
    world.services.ledger.append = () => Promise.reject(new Error("disk full"));
    open(world.services);
    await press("Start");
    await atBlock("Words");
    await spend(world, 1);
    await words();
    expect(await screen.findByText("Error: disk full", {}, SLOW)).toBeInTheDocument();
    await press("Continue");
    await atBlock("Grammar");
  });
});

describe("the composition root", () => {
  it("calls only commands and database actions that the window is allowed", async () => {
    const world = sqliteWorld();
    const { services } = world;
    const address = "https://example.invalid/v1";
    await services.provider.getProvider();
    await services.provider.setProvider(address);
    await services.provider.saveKey(address, "not-a-key");
    await services.provider.hasKey(address);
    await services.provider.deleteKey(address);
    await services.grammarCheck.check("Hallo").catch(() => {});
    await services.speech.status();
    await services.speech.synthesize("Hallo");
    await services.ai.complete("coach", { level: "A2", sublevel: "A2.2", l1: "en", lang: "en", text: "Hallo" });
    const { permissions } = JSON.parse(readFileSync("src-tauri/capabilities/default.json", "utf8")) as {
      permissions: string[];
    };
    expect(world.commands.size).toBe(9);
    for (const command of world.commands) expect(permissions).toContain(`allow-${command.replaceAll("_", "-")}`);
    // The stores load the database, select and execute.
    expect(permissions).toEqual(expect.arrayContaining(["sql:default", "sql:allow-execute"]));
  });
});

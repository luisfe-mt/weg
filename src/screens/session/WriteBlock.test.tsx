import { StrictMode } from "react";
import { cleanup, act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import type { AiGateway, AiFailureKind, CoachOutput } from "@/ports/ai-gateway";
import type { GrammarMatch } from "@/ports/grammar-check";
import { aiError, createScriptedAiGateway, type ScriptedAiGateway } from "@/test/fakes/ai-gateway";
import { createFakeGrammarCheck } from "@/test/fakes/grammar-check";
import { createFakeServices } from "@/test/fakes/services";
import { createSettingsStore } from "@/test/fakes/stores";
import { Session } from "../Session";
import type { BlockProps, Lesson, Services } from "./types";
import { WriteBlock } from "./WriteBlock";
import { SAVE_LIMIT_MS } from "./record";
import { TEXT as WRITE_TEXT } from "./write/messages";
import { createErrorLog } from "@/test/fakes/stores";
import { Practice } from "../write/Practice";

const sublevel = getSublevel("A2.2");
const task = sublevel.writeTasks![0]!;

const TEXT = "Am Dienstak kann ich nicht kommen, weil ich muss arbeiten.";
const ORDER: CoachOutput["errors"][number] = {
  wrong: "weil ich muss arbeiten",
  right: "weil ich arbeiten muss",
  tag: "word-order",
  hint: "Mira dónde está el verbo.",
  rule: "En una frase con weil el verbo va al final.",
};

/** A LanguageTool match on the first place of `wrong` in `text`. */
function match(text: string, wrong: string, replacement: string, categoryId = "GRAMMAR"): GrammarMatch {
  const offset = text.indexOf(wrong);
  return { offset, length: wrong.length, message: "m", replacements: [replacement], ruleId: "R", categoryId };
}
/** Agrees with the Coach on the word order, and alone finds the spelling mistake. */
const MATCHES = [
  match(TEXT, "ich muss arbeiten", "ich arbeiten muss"),
  match(TEXT, "Dienstak", "Dienstag", "TYPOS"),
];

const coach = (...replies: Array<CoachOutput["errors"] | Error>) =>
  createScriptedAiGateway({ coach: replies.map((r) => (r instanceof Error ? r : { errors: r })) });

function setup(over: Partial<Services> = {}, props: Partial<BlockProps> = {}) {
  const services: Services = {
    ...createFakeServices(),
    ai: coach([ORDER]),
    grammarCheck: createFakeGrammarCheck(MATCHES),
    ...over,
  };
  const onDone = vi.fn();
  const all: BlockProps = {
    block: { kind: "write", minutes: 10, done: false },
    plan: {
      day: "2026-01-15",
      sublevelId: "A2.2",
      lessonIndex: 1,
      themeId: task.theme,
      writeTaskId: task.id,
      blocks: [],
    },
    sublevel,
    l1: "es",
    services,
    paused: false,
    secondsDone: 0,
    onDone,
    ...props,
  };
  const view = render(<WriteBlock {...all} />);
  return { ...view, services, onDone, props: all };
}

const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your text" });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const submit = async (value?: string) => {
  if (value !== undefined) type(value);
  await press(/Ctrl\+Enter/);
};
const items = () => within(screen.getByRole("list", { name: "Corrections" })).getAllByRole("listitem");
const attempts = (services: Services) => services.attempts.list();
/** Everything in the page, shown or not, with every attribute. */
const page = () => new XMLSerializer().serializeToString(document.body);

/** The focus moves a moment after the render, once the session has done its part. */
const soon = () => act(() => new Promise<void>((resolve) => setTimeout(resolve)));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

/** A store whose saves fail the first `failures` times, or wait until `release` is called. */
function store({ failures = 0, slow = false } = {}) {
  const real = createFakeServices().attempts;
  let left = failures;
  const held: Array<() => void> = [];
  const attempts: Services["attempts"] = {
    ...real,
    save: async (attempt) => {
      if (slow) await new Promise<void>((resolve) => held.push(resolve));
      if (left-- > 0) throw new Error("disk full");
      return real.save(attempt);
    },
  };
  const release = () => act(async () => held.splice(0).forEach((resolve) => resolve()));
  return { attempts, release, texts: async () => (await real.list()).map((a) => a.response) };
}

const pressKey = (key: string) => act(async () => void fireEvent.keyDown(document.activeElement!, { key }));

/** The block inside the real session, which hides it while paused and unmounts it on leaving. */
function inSession(over: Partial<Services> = {}) {
  const services: Services = {
    ...createFakeServices(),
    ai: coach([ORDER]),
    grammarCheck: createFakeGrammarCheck(MATCHES),
    ...over,
  };
  const lesson: Lesson = {
    plan: {
      day: "2026-01-15",
      sublevelId: "A2.2",
      lessonIndex: 1,
      themeId: task.theme,
      writeTaskId: task.id,
      blocks: [{ kind: "write", minutes: 10, done: false }],
    },
    sublevel,
    grammar: sublevel.grammar[0]!,
    earlierGrammar: [],
    seed: 1,
    l1: "es",
    shadowLines: [],
  };
  const onExit = vi.fn();
  const view = render(<Session lesson={lesson} services={services} onExit={onExit} />);
  // The real App takes the session off the screen.
  onExit.mockImplementation(() => view.unmount());
  return { ...view, services, onExit };
}

const NOT_SAVED = /No se ha podido guardar tu texto/;
const FINISH_ANYWAY = /Pulsa «Finish block» otra vez/;

describe("WriteBlock: after closing the app", () => {
  /** A first visit on the given services, then a new one as after closing: nothing is cleaned up. */
  async function reopen(first: ReturnType<typeof setup>) {
    await soon();
    first.container.remove();
    return setup({}, { services: first.services });
  }

  it("has the text that was typed, saved or not", async () => {
    const first = setup();
    await soon();
    type("Ich kann nicht");
    await soon();
    await reopen(first);
    await soon();
    expect(field().value).toBe("Ich kann nicht");
  });

  it("shows the hints again, logs nothing more, and counts the resubmit as before", async () => {
    const first = setup();
    await soon();
    await submit(TEXT);
    await soon();
    const logged = (await first.services.errors.list()).length;
    expect(logged).toBeGreaterThan(0);
    const calls = vi.spyOn(first.services.ai, "complete");
    const second = await reopen(first);
    await soon();
    expect(screen.getByRole("heading", { name: "Feedback" })).toBeInTheDocument();
    expect(items()).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Submit again/ })).toBeInTheDocument();
    // The same text is not sent again.
    await submit();
    expect(calls).not.toHaveBeenCalled();
    // The one resubmit: the text is checked, logs nothing more, and the box closes.
    (first.services.ai as ScriptedAiGateway).complete = coach([ORDER]).complete;
    await submit(`${TEXT} Danke.`);
    await soon();
    expect((await first.services.errors.list())).toHaveLength(logged);
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
    second.container.remove();
    setup({}, { services: first.services });
    await soon();
    expect(field()).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
  });

  it("keeps the fixes shown, and tells the truth in the summary", async () => {
    const first = setup();
    await soon();
    await submit(TEXT);
    await press("Show fixes");
    const second = await reopen(first);
    await soon();
    expect(screen.getByRole("heading", { name: "Fixes" })).toBeInTheDocument();
    await press("Finish block");
    expect(second.onDone).toHaveBeenCalledWith("10 words, 2 corrections");
  });

  it("goes by the stored texts when the state cannot be read", async () => {
    const services = createFakeServices();
    await services.attempts.save({ at: "2026-01-15T08:00:00.000Z", sublevelId: sublevel.id, kind: "writing", taskId: task.id, response: "Alt", feedback: null });
    services.settings.get = () => Promise.reject(new Error("damaged"));
    setup({}, { services });
    await soon();
    expect(field().value).toBe("Alt");
  });

  it.each([
    ["of another day", { day: "2026-01-14" }],
    ["of another task", { taskId: "another" }],
    ["of another sublevel", { sublevelId: "A2.1" }],
  ])("shows nothing %s", async (_name, over) => {
    const services = createFakeServices();
    const state = { day: "2026-01-15", sublevelId: sublevel.id, taskId: task.id, at: "2026-01-15T08:00:00.000Z", draft: "Alt", checks: 0, revealed: false, logged: false };
    await services.settings.set("writing", { ...state, ...over });
    setup({}, { services });
    await soon();
    expect(field().value).toBe("");
  });

  const STATE = {
    day: "2026-01-15",
    sublevelId: sublevel.id,
    taskId: task.id,
    at: "2026-01-15T08:00:00.000Z",
    draft: "Alt",
    checks: 2,
    revealed: false,
    logged: true,
  };

  it("keeps the count and the log flag when the learner types before they are read", async () => {
    const services = createFakeServices();
    await services.settings.set("writing", STATE);
    const get = services.settings.get;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    services.settings.get = async (key) => (await held, get(key));
    setup({}, { services });
    type("Neu");
    await act(async () => release());
    await soon();
    expect(field().value).toBe("Neu");
    expect(field()).toHaveAttribute("readonly");
    type("Neu");
    await soon();
    expect(await get("writing")).toMatchObject({ checks: 2, logged: true });
  });

  it("sends nothing for a submit pressed before the earlier visit is read, if that used up the resubmit", async () => {
    const services = createFakeServices();
    await services.settings.set("writing", STATE);
    const get = services.settings.get;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    services.settings.get = async (key) => (await held, get(key));
    const calls = vi.fn(services.ai.complete);
    services.ai = { ...services.ai, complete: calls as Services["ai"]["complete"] };
    setup({}, { services });
    await submit("Neu");
    await act(async () => release());
    await soon();
    expect(calls).not.toHaveBeenCalled();
  });

  it("restores the state when the stored texts cannot be listed", async () => {
    const services = createFakeServices();
    await services.settings.set("writing", STATE);
    services.attempts.list = () => Promise.reject(new Error("broken"));
    setup({}, { services });
    await soon();
    expect(field().value).toBe("Alt");
    expect(field()).toHaveAttribute("readonly");
    expect(page()).not.toContain("No se ha podido cargar el texto");
  });

  it("does not write over a stored state just by being opened", async () => {
    const services = createFakeServices();
    const yesterday = { ...STATE, day: "2026-01-14" };
    await services.settings.set("writing", yesterday);
    setup({}, { services });
    await soon();
    await soon();
    expect(await services.settings.get("writing")).toEqual(yesterday);
  });

  it.each([
    ["en", "This task will be offered again another day, because the text has fewer than 10 words."],
    ["es", "Esta tarea volverá a aparecer otro día, porque el texto tiene menos de 10 palabras."],
  ] as const)("says after nine unchecked words that the task comes back (%s)", async (l1, sentence) => {
    const { onDone } = setup({}, { l1 });
    await soon();
    type("eins zwei drei vier fünf sechs sieben acht neun");
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith(`9 words, not checked. ${sentence}`);
  });

  it("says nothing of the kind after ten words", async () => {
    const { onDone } = setup();
    await soon();
    type("eins zwei drei vier fünf sechs sieben acht neun zehn");
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("10 words, not checked");
  });

  it("does not say the task comes back once a long enough text was stored", async () => {
    const { onDone } = setup({ settings: createSettingsStore({ offlineMode: true }) });
    await soon();
    await submit("eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf");
    type("eins zwei");
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("12 words, not checked");
  });

  it("nor when the long text was stored on an earlier visit", async () => {
    const attempts = createFakeServices().attempts;
    const given = { sublevelId: sublevel.id, kind: "writing" as const, taskId: task.id, feedback: null };
    const long = "eins zwei drei vier fünf sechs sieben acht neun zehn";
    await attempts.save({ ...given, at: "2026-01-15T08:00:00.000Z", response: long });
    await attempts.save({ ...given, at: "2026-01-15T08:30:00.000Z", response: "eins zwei" });
    const { onDone } = setup({ attempts });
    await soon();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("2 words, not checked");
  });

  it("warns while what is typed cannot be kept", async () => {
    const services = createFakeServices();
    services.settings.set = () => Promise.reject(new Error("disk full"));
    setup({}, { services });
    await soon();
    type("Neu");
    await soon();
    expect(page()).toContain("Ahora no se puede guardar lo que escribes.");
  });
});

describe("WriteBlock: what was written on an earlier visit today", () => {
  const earlier = async (over: Partial<Parameters<Services["attempts"]["save"]>[0]> = {}) => {
    const attempts = createFakeServices().attempts;
    const given = { sublevelId: sublevel.id, kind: "writing" as const, taskId: task.id, feedback: null };
    await attempts.save({ ...given, at: "2026-01-15T08:00:00.000Z", response: "Erster Entwurf", ...over });
    return attempts;
  };

  it("is back in the box, and is not saved a second time", async () => {
    const attempts = await earlier();
    await attempts.save({
      sublevelId: sublevel.id,
      kind: "writing",
      taskId: task.id,
      feedback: null,
      at: "2026-01-15T08:30:00.000Z",
      response: "Zweiter Entwurf",
    });
    const { onDone, unmount } = setup({ attempts });
    await soon();
    expect(field().value).toBe("Zweiter Entwurf");
    await press("Finish block");
    unmount();
    expect(onDone).toHaveBeenCalledWith(
      "2 words, not checked. Esta tarea volverá a aparecer otro día, porque el texto tiene menos de 10 palabras.",
    );
    expect(await attempts.list()).toHaveLength(2);
  });

  it.each([
    ["from another day", { at: "2026-01-14T08:00:00.000Z" }],
    ["for another task", { taskId: "another" }],
  ])("stays away when it is %s", async (_, over) => {
    setup({ attempts: await earlier(over) });
    await soon();
    expect(field().value).toBe("");
  });

  it("does not replace what the learner has typed meanwhile", async () => {
    const attempts = await earlier();
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    setup({ attempts: { ...attempts, list: async (filter) => (await held, attempts.list(filter)) } });
    type("Neu");
    await act(async () => answer());
    await soon();
    expect(field().value).toBe("Neu");
  });

  it("is reported when it cannot be loaded, and the block goes on", async () => {
    const attempts = createFakeServices().attempts;
    setup({ attempts: { ...attempts, list: () => Promise.reject(new Error("broken")) } });
    await soon();
    expect(page()).toContain("No se ha podido cargar el texto que escribiste antes.");
    type(TEXT);
    expect(field().value).toBe(TEXT);
  });
});

describe("WriteBlock: the ways out, when saving goes wrong", () => {
  it.each(["typed", "edited after a check"])("Finish waits for a slow save of a text %s", async (how) => {
    const slow = store({ slow: true });
    const { onDone } = setup({ attempts: slow.attempts, ai: coach([ORDER]) });
    if (how === "edited after a check") {
      await submit(TEXT);
      await slow.release();
      await slow.release();
    }
    type(`${TEXT} Neu.`);
    await press("Finish block");
    expect(screen.getByText("Guardando tu texto…")).toBeInTheDocument();
    expect(field()).toHaveAttribute("readonly");
    await press("Finish block");
    expect(onDone).not.toHaveBeenCalled();
    await slow.release();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect((await slow.texts()).at(-1)).toBe(`${TEXT} Neu.`);
  });

  it.each(["typed", "edited after a check"])("Finish stays when a text %s cannot be saved", async (how) => {
    const failing = store();
    let broken = false;
    const save = failing.attempts.save;
    failing.attempts.save = (a) => (broken ? Promise.reject(new Error("full")) : save(a));
    const { onDone } = setup({ attempts: failing.attempts });
    if (how === "edited after a check") await submit(TEXT);
    broken = true;
    type(`${TEXT} Neu.`);
    await press("Finish block");
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
    expect(field()).not.toHaveAttribute("readonly");
    await press("Finish block");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("warns again, not finishing, when the text changed after the warning", async () => {
    const { onDone } = setup({ attempts: store({ failures: 9 }).attempts });
    type(TEXT);
    await press("Finish block");
    type(`${TEXT} Neu.`);
    await press("Finish block");
    expect(onDone).not.toHaveBeenCalled();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("tries a failed save again, and then finishes without a warning", async () => {
    const once = store({ failures: 1 });
    const { onDone } = setup({ attempts: once.attempts, ai: coach() , settings: createSettingsStore({ offlineMode: true }) });
    await submit(TEXT);
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    await press("Finish block");
    expect(await once.texts()).toEqual([TEXT]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("still checks a text it cannot save, and says so", async () => {
    setup({ attempts: store({ failures: 9 }).attempts });
    await submit(TEXT);
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
    expect(items()).toHaveLength(2);
  });

  it("does not claim the text is unsaved when only the feedback could not be saved", async () => {
    const real = createFakeServices().attempts;
    setup({ attempts: { ...real, save: (a) => (a.feedback ? Promise.reject(new Error("full")) : real.save(a)) } });
    await submit(TEXT);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("goes on after a while when a save never answers, saying the text is not saved", async () => {
    vi.useFakeTimers();
    const hung = store({ slow: true });
    const { onDone } = setup({ attempts: hung.attempts });
    await submit(TEXT);
    await wait(4999);
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
    await wait(1);
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(items()).toHaveLength(2);

    type(`${TEXT} Neu.`);
    await press("Finish block");
    await wait(5000);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
    await press("Finish block");
    await wait(5000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("does not finish when the session was paused while saving", async () => {
    const slow = store({ slow: true });
    const { onDone, rerender, props } = setup({ attempts: slow.attempts });
    type(TEXT);
    await press("Finish block");
    rerender(<WriteBlock {...props} paused />);
    rerender(<WriteBlock {...props} />);
    await slow.release();
    expect(onDone).not.toHaveBeenCalled();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("asks the store only once for a text it is already saving", async () => {
    const slow = store({ slow: true });
    const save = vi.spyOn(slow.attempts, "save");
    const { rerender, props, unmount } = setup({ attempts: slow.attempts });
    type(TEXT);
    rerender(<WriteBlock {...props} paused />);
    await act(async () => void unmount());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps the warning when an older save succeeds after a newer one failed", async () => {
    vi.useFakeTimers();
    const real = createFakeServices().attempts;
    let release = () => {};
    const attempts: Services["attempts"] = {
      ...real,
      // The first text hangs; anything newer fails; feedback is saved.
      save: async (a) => {
        if (a.feedback) return real.save(a);
        if (a.response !== TEXT) throw new Error("full");
        await new Promise<void>((resolve) => (release = resolve));
        return real.save(a);
      },
    };
    setup({ attempts, ai: coach(aiError("network")), grammarCheck: createFakeGrammarCheck(new Error("down")) });
    await submit(TEXT);
    await wait(5000);
    type(`${TEXT} Neu.`);
    await press("Finish block");
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
    await act(async () => release());
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
  });

  it("drops the warning when the save that hung stores the text after all", async () => {
    vi.useFakeTimers();
    const real = createFakeServices().attempts;
    let release = () => {};
    const attempts: Services["attempts"] = {
      ...real,
      // The text hangs, and saving it again with its feedback fails.
      save: async (a) => {
        if (a.feedback) throw new Error("full");
        await new Promise<void>((resolve) => (release = resolve));
        return real.save(a);
      },
    };
    setup({ attempts });
    await submit(TEXT);
    await wait(5000);
    expect(screen.getByText(NOT_SAVED)).toBeInTheDocument();
    await act(async () => release());
    expect(screen.queryByText(NOT_SAVED)).not.toBeInTheDocument();
  });

  it("does not store a text again because an older save answered late", async () => {
    const real = createFakeServices().attempts;
    let release = () => {};
    const attempts: Services["attempts"] = {
      ...real,
      save: async (a) => {
        if (a.response === TEXT) await new Promise<void>((resolve) => (release = resolve));
        return real.save(a);
      },
    };
    const { rerender, props } = setup({ attempts });
    type(TEXT);
    rerender(<WriteBlock {...props} paused />);
    rerender(<WriteBlock {...props} />);
    type(`${TEXT} Neu.`);
    rerender(<WriteBlock {...props} paused />);
    await soon();
    await act(async () => release());
    rerender(<WriteBlock {...props} />);
    await press("Finish block");
    expect((await real.list()).map((a) => a.response).sort()).toEqual([TEXT, `${TEXT} Neu.`]);
  });

  it("says that the check was stopped when Finish cannot save the text", async () => {
    const slow = slowCoach();
    setup({ ai: slow.ai, attempts: store({ failures: 9 }).attempts });
    await submit(TEXT);
    await press("Finish block");
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
    expect(screen.getByText("Se ha parado la revisión. Envía tu texto otra vez para que se revise.")).toBeInTheDocument();
    await press("Submit (Ctrl+Enter)");
    expect(screen.queryByText(/Se ha parado la revisión/)).not.toBeInTheDocument();
  });

  it("drops the word that the check was stopped once nothing can be submitted any more", async () => {
    const real = createFakeServices().attempts;
    let broken = false;
    const attempts: Services["attempts"] = {
      ...real,
      save: (a) => (broken ? Promise.reject(new Error("full")) : real.save(a)),
    };
    // The Coach answers the first check and never the second.
    let calls = 0;
    const ai = {
      ...createScriptedAiGateway(),
      complete: () =>
        calls++ ? new Promise(() => {}) : Promise.resolve({ output: { errors: [ORDER] }, model: "m", promptVersion: "1" }),
    } as unknown as AiGateway;
    setup({ ai, attempts });
    await submit(TEXT);
    // The second check still runs, and its text cannot be saved.
    broken = true;
    await submit(`${TEXT} Neu.`);
    await press("Finish block");
    expect(screen.getByText(/Se ha parado la revisión/)).toBeInTheDocument();
    await press("Show fixes");
    expect(screen.queryByText(/Se ha parado la revisión/)).not.toBeInTheDocument();
  });

  it("does not warn when an older save fails after a newer text was saved", async () => {
    vi.useFakeTimers();
    const real = createFakeServices().attempts;
    let fail = () => {};
    const attempts: Services["attempts"] = {
      ...real,
      save: async (a) => {
        if (!a.feedback && a.response === TEXT) {
          await new Promise<void>((_resolve, reject) => (fail = () => reject(new Error("busy"))));
        }
        return real.save(a);
      },
    };
    const { onDone } = setup({ attempts, ai: coach(aiError("network")), grammarCheck: createFakeGrammarCheck(new Error("down")) });
    await submit(TEXT);
    await wait(5000);
    type(`${TEXT} Neu.`);
    await press("Finish block");
    expect(onDone).toHaveBeenCalledTimes(1);
    await act(async () => fail());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the warning when the text is again one that is saved", async () => {
    const real = createFakeServices().attempts;
    let broken = false;
    const attempts: Services["attempts"] = {
      ...real,
      save: (a) => (broken ? Promise.reject(new Error("full")) : real.save(a)),
    };
    const { onDone } = setup({ attempts });
    await submit(TEXT);
    broken = true;
    type(`${TEXT} Neu.`);
    await press("Finish block");
    type(TEXT);
    await press("Finish block");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("saves a text whose slow save fails after the session was left", async () => {
    const real = createFakeServices().attempts;
    let fail = () => {};
    let calls = 0;
    const attempts: Services["attempts"] = {
      ...real,
      save: async (a) => {
        if (++calls === 1) await new Promise<void>((_resolve, reject) => (fail = () => reject(new Error("busy"))));
        return real.save(a);
      },
    };
    inSession({ attempts });
    type(TEXT);
    await pressKey("Escape");
    await press("Leave session");
    await act(async () => fail());
    expect((await real.list()).map((a) => a.response)).toEqual([TEXT]);
  });

  it.each(["pause and resume", "pause, resume and pause"])("warns before finishing after a failed save and %s", async (order) => {
    const { onExit } = inSession({ attempts: store({ failures: 99 }).attempts });
    type(TEXT);
    await press("Finish block");
    expect(screen.getByText(FINISH_ANYWAY)).toBeInTheDocument();
    await pressKey("Escape");
    expect(screen.getByText(/Pulsa «Resume» y cópialo/)).toBeVisible();
    await press("Resume");
    if (order === "pause, resume and pause") {
      await pressKey("Escape");
      expect(screen.getByText(/Pulsa «Resume» y cópialo/)).toBeVisible();
      await press("Leave session");
      expect(onExit).toHaveBeenCalled();
    } else {
      expect(field()).toHaveValue(TEXT);
      expect(screen.getByText(NOT_SAVED)).toBeVisible();
      await press("Finish block");
      expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    }
  });

  it("is saved at a pause, and Leave session adds nothing", async () => {
    const { services } = inSession();
    type("Tu\u0308r");
    await pressKey("Escape");
    expect((await attempts(services)).map((a) => a.response)).toEqual(["T\u00fcr"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await press("Leave session");
    expect(await attempts(services)).toHaveLength(1);
  });

  it("says on the pause screen that a text is still being saved, until it is", async () => {
    const slow = store({ slow: true });
    inSession({ attempts: slow.attempts });
    type(TEXT);
    await pressKey("Escape");
    expect(screen.getByRole("alert")).toHaveTextContent("Tu texto todavía no está guardado.");
    expect(screen.getByRole("alert")).toBeVisible();
    await slow.release();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(await slow.texts()).toEqual([TEXT]);
  });

  it("says on the pause screen that the text could not be saved, and tries again on leaving", async () => {
    const once = store({ failures: 1 });
    inSession({ attempts: once.attempts });
    type(TEXT);
    await pressKey("Escape");
    expect(screen.getByRole("alert")).toHaveTextContent(/Pulsa «Resume» y cópialo/);
    expect(screen.getByRole("alert")).toBeVisible();
    await press("Leave session");
    expect(await once.texts()).toEqual([TEXT]);
  });

  it("keeps saying so on the pause screen when the store always fails", async () => {
    inSession({ attempts: store({ failures: 9 }).attempts });
    type(TEXT);
    await pressKey("Escape");
    expect(screen.getByRole("alert")).toHaveTextContent(/Pulsa «Resume» y cópialo/);
    await press("Resume");
    expect(field()).toHaveValue(TEXT);
    expect(screen.getByRole("alert")).toHaveTextContent(NOT_SAVED);
  });

  it("finishes inside the session only once the text is saved", async () => {
    const failing = store({ failures: 1 });
    inSession({ attempts: failing.attempts });
    type(TEXT);
    await press("Finish block");
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    await press("Finish block");
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(await failing.texts()).toEqual([TEXT]);
  });

  it("takes the focus to the message on Resume when nothing answered", async () => {
    let fail = () => {};
    const ai = {
      ...createScriptedAiGateway(),
      complete: () => new Promise((_resolve, reject) => (fail = () => reject(aiError("network")))),
    } as unknown as AiGateway;
    inSession({ ai, grammarCheck: createFakeGrammarCheck(new Error("down")) });
    await submit(TEXT);
    field().focus();
    await pressKey("Escape");
    await act(async () => fail());
    await soon();
    await press("Resume");
    await soon();
    expect(screen.getByText(/Tu texto no se ha revisado/).closest('[role="status"]')).toHaveFocus();
  });

  it.each(["before", "after"])("takes the focus to the feedback on Resume, answered %s it", async (when) => {
    const slow = slowCoach();
    inSession({ ai: slow.ai });
    await submit(TEXT);
    field().focus();
    await pressKey("Escape");
    if (when === "before") await slow.answer([ORDER]);
    await soon();
    await press("Resume");
    if (when === "after") await slow.answer([ORDER]);
    await soon();
    expect(screen.getByRole("heading", { name: "Feedback" })).toHaveFocus();
  });
});

/** A Coach that answers only when the test says so. */
function slowCoach() {
  let answer: (errors: CoachOutput["errors"]) => void = () => {};
  const signals: AbortSignal[] = [];
  const reply = new Promise<CoachOutput["errors"]>((resolve) => (answer = resolve));
  const ai = {
    ...createScriptedAiGateway(),
    complete: async (_role: unknown, _input: unknown, opts?: { signal?: AbortSignal }) => {
      signals.push(opts!.signal!);
      return { output: { errors: await reply }, model: "m", promptVersion: "1" };
    },
  } as unknown as AiGateway;
  return { ai, signals, answer: (errors: CoachOutput["errors"]) => act(async () => answer(errors)) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WriteBlock: the task", () => {
  it("shows the instructions in German, the gloss on a toggle and a word counter", () => {
    setup();
    expect(screen.getByText(task.instructions)).toHaveAttribute("lang", "de");
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription(expect.stringContaining(task.instructions));

    expect(screen.queryByText(task.instructionsGloss.es)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show translation" }));
    expect(screen.getByText(task.instructionsGloss.es)).toHaveAttribute("lang", "es");
    fireEvent.click(screen.getByRole("button", { name: "Hide translation" }));
    expect(screen.queryByText(task.instructionsGloss.es)).not.toBeInTheDocument();

    expect(screen.getByText("0 words (aim: 60 to 80)")).toBeInTheDocument();
    type("Hallo — ich   komme\n um 9.");
    expect(screen.getByText("5 words (aim: 60 to 80)")).toBeInTheDocument();
  });

  it("takes its time from the block, not from the task", () => {
    expect(task.minutes).toBe(10);
    setup({}, { block: { kind: "write", minutes: 16, done: false } });
    expect(screen.getByRole("timer")).toHaveTextContent("Time left: 16:00");
  });

  it("shows German in large type and leaves the learner's spelling alone", async () => {
    setup();
    expect(screen.getByText(task.format)).toHaveAttribute("lang", "de");
    expect(screen.getByText(task.instructions)).toHaveClass("text-2xl");
    expect(field()).toHaveAttribute("lang", "de");
    expect(field()).toHaveClass("text-2xl");
    expect(field()).toHaveAttribute("spellcheck", "false");
    await submit(TEXT);
    for (const quoted of [ORDER.wrong, "Dienstak"]) {
      expect(screen.getByText(quoted)).toHaveAttribute("lang", "de");
      expect(screen.getByText(quoted)).toHaveClass("text-2xl");
    }
  });

  it("counts the block's time down from what was already spent, stops while paused, and never blocks", async () => {
    vi.useFakeTimers();
    const { rerender, props } = setup({}, { secondsDone: 597 });
    const timer = () => screen.getByRole("timer");
    expect(timer()).toHaveTextContent("Time left: 0:03");
    act(() => void vi.advanceTimersByTime(1000));
    expect(timer()).toHaveTextContent("Time left: 0:02");
    rerender(<WriteBlock {...props} paused />);
    act(() => void vi.advanceTimersByTime(5000));
    rerender(<WriteBlock {...props} />);
    expect(timer()).toHaveTextContent("Time left: 0:02");
    act(() => void vi.advanceTimersByTime(9000));
    expect(timer()).toHaveTextContent("Time is up");
    expect(screen.getByText(/Se ha acabado el tiempo/)).toBeInTheDocument();

    await submit(TEXT);
    expect(items()).toHaveLength(2);
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  });

  it("types German letters with the buttons and with Alt", () => {
    setup();
    const letters = within(screen.getByRole("group", { name: /German letters/ }));
    fireEvent.click(letters.getByRole("button", { name: "ö" }));
    fireEvent.click(letters.getByRole("button", { name: "ü" }), { shiftKey: true });
    fireEvent.keyDown(field(), { key: "a", altKey: true });
    fireEvent.keyDown(field(), { key: "O", altKey: true, shiftKey: true });
    fireEvent.keyDown(field(), { key: "s", altKey: true, shiftKey: true });
    // AltGr is Ctrl with Alt, and types its own letters.
    fireEvent.keyDown(field(), { key: "u", altKey: true, ctrlKey: true });
    expect(field()).toHaveValue("öÜäÖß");
    expect(field()).toHaveAccessibleDescription(/pulsa Alt izquierdo/);
  });

  it("asks for a text instead of checking an empty one", async () => {
    const ai = coach();
    const { services } = setup({ ai });
    await submit("  \n ");
    expect(screen.getByText("Primero escribe algo.")).toBeInTheDocument();
    expect(ai.calls).toHaveLength(0);
    expect(await attempts(services)).toEqual([]);
  });

  it("can be finished without writing", async () => {
    const { onDone } = setup();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("No text written");
  });

  it("says when there is no task, and can be finished", () => {
    const { onDone } = setup({}, { plan: { day: "d", sublevelId: "A2.2", lessonIndex: 1, themeId: "t", blocks: [] } });
    expect(screen.getByText("Hoy no hay ninguna tarea de escritura.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish block" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Finish block" }));
    expect(onDone).toHaveBeenCalledWith("No writing task today");
  });
});

describe("WriteBlock: feedback", () => {
  it("sends the same NFC text to both checkers at once, and saves it first", async () => {
    const slow = slowCoach();
    const checked: string[] = [];
    const { services } = setup({
      ai: slow.ai,
      grammarCheck: {
        check: async (text) => {
          checked.push(text);
          return [];
        },
      },
    });
    const spy = vi.spyOn(slow.ai, "complete");
    await submit("Die Tu\u0308r ist zu.");
    // LanguageTool was asked while the Coach had not answered.
    expect(checked).toEqual(["Die T\u00fcr ist zu."]);
    expect(spy).toHaveBeenCalledWith(
      "coach",
      { level: "A2", sublevel: "A2.2", l1: "es", lang: "es", text: "Die T\u00fcr ist zu." },
      { signal: expect.any(AbortSignal) },
    );
    expect(field()).toHaveValue("Die T\u00fcr ist zu.");
    expect(await attempts(services)).toEqual([
      {
        id: "attempt-1",
        at: "2026-01-15T09:00:00.000Z",
        sublevelId: "A2.2",
        kind: "writing",
        taskId: task.id,
        response: "Die T\u00fcr ist zu.",
        feedback: null,
      },
    ]);
    expect(screen.getByText("Revisando tu texto…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show fixes" })).not.toBeInTheDocument();
    expect(field()).toHaveAttribute("readonly");
  });

  it("shows hints first, with no answer anywhere in the page, and then the fixes", async () => {
    const other = match(TEXT, "nicht kommen", "keinesfalls kommen");
    const ai = coach([ORDER, { ...ORDER, wrong: "nicht kommen", right: "nie kommen", tag: "lexical", hint: "Otra pista." }]);
    const { services } = setup({ ai, grammarCheck: createFakeGrammarCheck([...MATCHES, other]) });
    await submit(TEXT);

    await soon();
    expect(screen.getByRole("heading", { name: "Feedback" })).toHaveFocus();
    expect(screen.getByText(ORDER.hint)).toBeInTheDocument();
    for (const answer of ["weil ich arbeiten muss", "nie kommen", "keinesfalls kommen", "Dienstag", ORDER.rule, "Fix:"]) {
      expect(page()).not.toContain(answer);
    }

    // As a real click or Enter would, take the focus to the button first.
    screen.getByRole("button", { name: "Show fixes" }).focus();
    await press("Show fixes");
    await soon();
    expect(screen.getByRole("heading", { name: "Fixes" })).toHaveFocus();
    expect(screen.getByText("weil ich arbeiten muss")).toHaveAttribute("lang", "de");
    expect(screen.getByText("Dienstag")).toHaveAttribute("lang", "de");
    expect(screen.getAllByText(ORDER.rule).length).toBeGreaterThan(0);
    expect(screen.getByText("keinesfalls kommen")).toHaveAttribute("lang", "de");
    expect(screen.getByText("keinesfalls kommen").closest("p")).toHaveTextContent(
      "LanguageTool propone otra cosa, por ejemplo «keinesfalls kommen» en lugar de «nicht kommen».",
    );
    // The answers are on screen now, so there is no resubmit.
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show fixes" })).not.toBeInTheDocument();
    expect(field()).toHaveAttribute("readonly");
    expect((await attempts(services)).at(-1)?.feedback?.corrections).toHaveLength(3);
  });

  it("marks what only one checker found grey and in words", async () => {
    const { services } = setup();
    await submit(TEXT);
    expect(screen.getByText(/«unsure» \(dudoso\)/)).toBeInTheDocument();
    const [sure, unsure] = items();
    expect(sure).toHaveTextContent("weil ich muss arbeiten");
    expect(sure).not.toHaveTextContent("unsure");
    expect(sure).not.toHaveClass("text-muted-foreground");
    expect(unsure).toHaveTextContent("unsure");
    expect(unsure).toHaveTextContent("Dienstak");
    expect(unsure).toHaveClass("text-muted-foreground");
    expect((await attempts(services)).at(-1)?.feedback).toEqual({
      corrections: [
        { wrong: ORDER.wrong, right: ORDER.right, hint: ORDER.hint, rule: ORDER.rule, tag: "word-order", sure: true },
        expect.objectContaining({ wrong: "Dienstak", right: "Dienstag", tag: "spelling", sure: false }),
      ],
      moreCount: 0,
    });
  });

  it("shows at most three and says how many more", async () => {
    const text = "aa bb cc dd ee";
    const grammarCheck = createFakeGrammarCheck(text.split(" ").map((w) => match(text, w, `${w}x`, "TYPOS")));
    const { onDone } = setup({ ai: coach([]), grammarCheck });
    await submit(text);
    expect(items()).toHaveLength(3);
    expect(screen.getByText("2 more")).toBeInTheDocument();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("5 words, 5 corrections");
  });

  it("shows the general hint instead of one that gives the answer away", async () => {
    setup({ ai: coach([{ ...ORDER, hint: "Escribe: weil ich arbeiten muss" }]) });
    await submit(TEXT);
    expect(screen.getByText("Revisa el orden de las palabras.")).toBeInTheDocument();
    expect(page()).not.toContain("weil ich arbeiten muss");
  });

  const LOST = { ...ORDER, wrong: "nicht im Text" };

  it.each([
    ["es", "No se puede mostrar una observación del Coach. Puede haber un error en tu texto."],
    ["en", "One remark from the Coach cannot be shown. There may be an error in your text."],
  ] as const)("never says in %s that there are no errors when a remark could not be placed", async (l1, message) => {
    const { onDone } = setup({ ai: coach([LOST]), grammarCheck: createFakeGrammarCheck([]) }, { l1 });
    await submit(TEXT);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(page()).not.toMatch(/no errors|no han encontrado errores|no ha encontrado errores/);
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("10 words, 0 corrections, 1 remark not shown");
  });

  it.each([
    ["es", "No se pueden mostrar 2 observaciones del Coach. Puede haber errores en tu texto."],
    ["en", "2 remarks from the Coach cannot be shown. There may be errors in your text."],
  ] as const)("says in %s how many remarks are missing beside the corrections", async (l1, message) => {
    const { services } = setup({ ai: coach([LOST, LOST]) }, { l1 });
    await submit(TEXT);
    // What can be shown is still stored.
    expect((await attempts(services)).at(-1)?.feedback?.corrections).toHaveLength(2);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(items()).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Show fixes" })).toBeInTheDocument();
  });

  it("stores no feedback, not an empty list, when nothing can be shown of what was reported", async () => {
    const { services } = setup({ ai: coach([LOST]), grammarCheck: createFakeGrammarCheck([]) });
    await submit(TEXT);
    // An empty list means "nothing wrong" to whoever reads the attempt later.
    expect((await attempts(services)).at(-1)?.feedback).toBeNull();
  });

  it("stores an empty list when both found nothing", async () => {
    const { services } = setup({ ai: coach([]), grammarCheck: createFakeGrammarCheck([]) });
    await submit(TEXT);
    expect((await attempts(services)).at(-1)?.feedback).toEqual({ corrections: [], moreCount: 0 });
  });

  it("says nothing about unplaced remarks when every one is placed", async () => {
    setup();
    await submit(TEXT);
    expect(page()).not.toMatch(/observaci/);
  });

  it("shows markup in a hint, a rule and a fix as text", async () => {
    const markup = '<img src=x onerror="alert(1)">';
    const { container } = setup({ ai: coach([{ ...ORDER, hint: markup, rule: `<b>${markup}`, right: `<i>y</i>` }]) });
    await submit(TEXT);
    expect(screen.getByText(markup)).toBeInTheDocument();
    await press("Show fixes");
    expect(screen.getByText(`<b>${markup}`)).toBeInTheDocument();
    expect(screen.getByText("<i>y</i>")).toBeInTheDocument();
    expect(container.querySelector("img, b, i")).toBeNull();
  });

  it("words a fix that leaves words out, and a match with no fix", async () => {
    const text = "Ich bin sehr sehr müde hier.";
    const grammarCheck = createFakeGrammarCheck([{ ...match(text, "hier", ""), replacements: [] }]);
    const { services } = setup({ ai: coach([{ ...ORDER, wrong: "sehr sehr", right: "" }]), grammarCheck });
    await submit(text);
    // The store needs a fix: without one the words are kept as they are.
    expect((await attempts(services)).at(-1)?.feedback?.corrections.map((c) => c.right)).toContain("hier");
    await press("Show fixes");
    expect(screen.getByText("Quita estas palabras.")).toBeInTheDocument();
    expect(screen.getByText("No se propone ninguna solución.")).toBeInTheDocument();
  });

  it("lets the learner resubmit once, and logs the errors of one of the two checks only", async () => {
    const ai = coach([ORDER], [ORDER]);
    const { services, onDone } = setup({ ai });
    const add = vi.spyOn(services.errors, "add");
    await submit(TEXT);
    expect(field()).not.toHaveAttribute("readonly");
    await submit(`${TEXT} Danke.`);

    expect((ai as ScriptedAiGateway).calls).toHaveLength(2);
    expect(add).toHaveBeenCalledTimes(1);
    expect(await services.errors.list()).toEqual([
      expect.objectContaining({ source: "coach", wrong: ORDER.wrong, right: ORDER.right }),
    ]);
    expect((await attempts(services)).map((a) => [a.response, a.feedback === null])).toEqual([
      [TEXT, true],
      [TEXT, false],
      [`${TEXT} Danke.`, true],
      [`${TEXT} Danke.`, false],
    ]);
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true }));
    expect(ai.calls).toHaveLength(2);
    expect(await attempts(services)).toHaveLength(4);

    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("11 words, 2 corrections");
  });

  it("sends nothing once the fixes are shown, even for a text edited before that", async () => {
    const ai = coach([ORDER]);
    setup({ ai });
    await submit(TEXT);
    type(`${TEXT} Neu.`);
    await press("Show fixes");
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true }));
    expect(ai.calls).toHaveLength(1);
  });

  it("logs from the second check when the first had nothing sure to log", async () => {
    const { services } = setup({ ai: coach(aiError("network"), [ORDER]) });
    await submit(TEXT);
    await submit(TEXT);
    expect(await services.errors.list()).toHaveLength(1);
  });

  it("submits with Ctrl+Enter, but not with a held key", async () => {
    const ai = coach([ORDER]);
    setup({ ai });
    type(TEXT);
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, repeat: true }));
    expect(ai.calls).toHaveLength(0);
    await act(async () => void fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true }));
    expect(ai.calls).toHaveLength(1);
  });

  it("does not let a held Enter key press the buttons", async () => {
    setup();
    await submit(TEXT);
    for (const button of ["Submit again (Ctrl+Enter)", "Show fixes", "Finish block"]) {
      // false: the default action, which is the click, was prevented.
      expect(fireEvent.keyDown(screen.getByRole("button", { name: button }), { key: "Enter", repeat: true })).toBe(false);
    }
  });

  it.each([
    ["en", "After word 9 of your text: “ich muss”."],
    ["es", "Después de la palabra 9 de tu texto: «ich muss»."],
  ] as const)("says in words where an error is (%s)", async (l1, sentence) => {
    setup({ ai: coach([{ ...ORDER, wrong: "arbeiten", right: "arbeiten gehen" }]), grammarCheck: createFakeGrammarCheck() }, { l1 });
    await submit(TEXT);
    expect(items()[0]).toHaveTextContent(sentence);
  });

  it.each([
    ["en", "At the start of your text."],
    ["es", "Al principio de tu texto."],
  ] as const)("says that an error is at the start (%s)", async (l1, sentence) => {
    setup({ ai: coach([{ ...ORDER, wrong: "Am", right: "An" }]), grammarCheck: createFakeGrammarCheck() }, { l1 });
    await submit(TEXT);
    expect(items()[0]).toHaveTextContent(sentence);
  });

  it("sends one check at a time", async () => {
    const slow = slowCoach();
    setup({ ai: slow.ai });
    await submit(TEXT);
    await submit();
    expect(slow.signals).toHaveLength(1);
  });

  it("takes the focus to the feedback only once the session is resumed", async () => {
    const slow = slowCoach();
    const { rerender, props } = setup({ ai: slow.ai });
    await submit(TEXT);
    rerender(<WriteBlock {...props} paused />);
    await slow.answer([ORDER]);
    await soon();
    expect(screen.getByRole("heading", { name: "Feedback" })).not.toHaveFocus();
    rerender(<WriteBlock {...props} />);
    await soon();
    expect(screen.getByRole("heading", { name: "Feedback" })).toHaveFocus();
  });

  it("hides Show fixes while the resubmitted text is checked", async () => {
    const answers: Array<(errors: CoachOutput["errors"]) => void> = [];
    const ai = {
      ...createScriptedAiGateway(),
      complete: () =>
        new Promise((resolve) => answers.push((errors) => resolve({ output: { errors }, model: "m", promptVersion: "1" }))),
    } as unknown as AiGateway;
    setup({ ai });
    await submit(TEXT);
    await act(async () => answers[0]!([ORDER]));
    expect(screen.getByRole("button", { name: "Show fixes" })).toBeInTheDocument();
    await submit(`${TEXT} Neu.`);
    expect(screen.queryByRole("button", { name: "Show fixes" })).not.toBeInTheDocument();
  });

  it("does not use up the resubmit on an unchanged text", async () => {
    const ai = coach([ORDER], [ORDER]);
    const { services } = setup({ ai });
    await submit(TEXT);
    await submit();
    expect(screen.getByText("Tu texto no ha cambiado. Cámbialo y vuelve a enviarlo.")).toBeInTheDocument();
    expect(ai.calls).toHaveLength(1);
    expect(await attempts(services)).toHaveLength(2);
    type(`${TEXT} Neu.`);
    expect(screen.queryByText(/Tu texto no ha cambiado/)).not.toBeInTheDocument();
    await submit();
    expect(ai.calls).toHaveLength(2);
  });

  it("checks an unchanged text again when a checker was missing, without using up the resubmit", async () => {
    const ai = coach(aiError("network"), [ORDER]);
    setup({ ai });
    await submit(TEXT);
    await submit();
    expect(ai.calls).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Submit again (Ctrl+Enter)" })).toBeInTheDocument();
  });

  it("says that nothing was found only when both looked", async () => {
    const { onDone } = setup({ ai: coach([]), grammarCheck: createFakeGrammarCheck() });
    await submit("Alles gut.");
    expect(screen.getByText("El Coach y LanguageTool no han encontrado errores.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show fixes" })).not.toBeInTheDocument();
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("2 words, 0 corrections");
  });
});

describe("WriteBlock: when a checker is missing", () => {
  it.each<[AiFailureKind, RegExp]>([
    ["no-key", /No hay ninguna clave guardada/],
    ["rate-limited", /está limitando las peticiones/],
    ["network", /No se puede contactar con el proveedor de IA, o tiene un fallo/],
    ["http", /ha rechazado la petición/],
    ["invalid-output", /no se ha podido usar/],
    ["role-blocked", /aprobado para corregir/],
    ["budget-exceeded", /límite de hoy/],
    ["offline", /modo sin conexión está activado/],
  ])("Coach unavailable (%s): shows what LanguageTool found, unsure", async (kind, message) => {
    const { services, onDone } = setup({ ai: coach(aiError(kind)) });
    await submit(TEXT);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByText("El Coach no ha revisado tu texto. Solo lo ha hecho LanguageTool.")).toBeInTheDocument();
    for (const item of items()) expect(item).toHaveTextContent("unsure");
    expect((await attempts(services)).at(-1)?.feedback?.corrections).toHaveLength(2);
    expect(await services.errors.list()).toEqual([]);
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("10 words, 2 corrections, checked in part");
  });

  it.each<[number, RegExp]>([
    [401, /ha rechazado tu clave\. Revisa la clave en Settings/],
    [403, /ha rechazado tu clave/],
    [502, /o tiene un fallo\. .*inténtalo más tarde/],
    [422, /ha rechazado la petición\. Inténtalo más tarde/],
  ])("tells what HTTP status %i from the Coach means", async (status, message) => {
    setup({ ai: coach(Object.assign(aiError("http"), { status })) });
    await submit(TEXT);
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it("says the Coach could not be used when its failure has no kind", async () => {
    setup({ ai: coach(new Error("boom")) });
    await submit(TEXT);
    expect(screen.getByText("No se ha podido usar el Coach.")).toBeInTheDocument();
  });

  it("keeps the text and claims nothing when the two answers cannot be merged", async () => {
    const broken = { ...match(TEXT, "Am", "An"), replacements: undefined as unknown as string[] };
    const { services, onDone } = setup({ grammarCheck: createFakeGrammarCheck([broken]) });
    await submit(TEXT);
    expect(screen.getByText(/Tu texto no se ha revisado/)).toBeInTheDocument();
    expect(await attempts(services)).toHaveLength(1);
    await press("Finish block");
    expect(onDone).toHaveBeenCalledWith("10 words, not checked");
  });

  it("LanguageTool unavailable: shows the Coach's corrections, unsure", async () => {
    const { services } = setup({ grammarCheck: createFakeGrammarCheck(new Error("down")) });
    await submit(TEXT);
    expect(screen.getByText(/LanguageTool no ha podido revisar/)).toBeInTheDocument();
    expect(items()).toHaveLength(1);
    expect(items()[0]).toHaveTextContent("unsure");
    expect((await attempts(services)).at(-1)?.feedback?.corrections).toHaveLength(1);
  });

  it.each([
    ["Coach", { ai: coach(aiError("network")), grammarCheck: createFakeGrammarCheck() }, "LanguageTool no ha encontrado errores."],
    ["LanguageTool", { ai: coach([]), grammarCheck: createFakeGrammarCheck(new Error("down")) }, "El Coach no ha encontrado errores."],
  ])("does not claim more than was checked without the %s", async (_missing, over, found) => {
    setup(over);
    await submit(TEXT);
    expect(screen.getByText(found)).toBeInTheDocument();
    expect(screen.queryByText(/El Coach y LanguageTool no han/)).not.toBeInTheDocument();
  });

  it("both unavailable: keeps the text, claims nothing, allows another try and finishing", async () => {
    const ai = coach(aiError("network"), aiError("rate-limited"), [ORDER], [ORDER]);
    let down = true;
    const grammarCheck = {
      check: async () => {
        if (down) throw new Error("down");
        return [];
      },
    };
    const { services, onDone } = setup({ ai, grammarCheck });
    await submit(TEXT);
    await soon();
    expect(screen.queryByRole("heading", { name: "Feedback" })).not.toBeInTheDocument();
    expect(screen.getByText(/No se puede contactar/).closest('[role="status"]')).toHaveFocus();
    expect(screen.getByText(/No se puede contactar/)).toBeInTheDocument();
    expect(screen.getByText(/Tu texto no se ha revisado/)).toBeInTheDocument();
    expect(page()).not.toContain("no han encontrado errores");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(await attempts(services)).toEqual([expect.objectContaining({ response: TEXT, feedback: null })]);
    await press("Finish block");
    expect(onDone).toHaveBeenLastCalledWith("10 words, not checked");

    // A failed try does not use up the one resubmit.
    await press("Try again (Ctrl+Enter)");
    down = false;
    await press("Try again (Ctrl+Enter)");
    expect(items()).toHaveLength(1);
    await submit(`${TEXT} Neu.`);
    expect(ai.calls).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
  });

  it("keeps the first hints when the resubmitted text cannot be checked", async () => {
    let down = false;
    const grammarCheck = {
      check: async () => {
        if (down) throw new Error("down");
        return [];
      },
    };
    const { onDone } = setup({ ai: coach([ORDER], aiError("network")), grammarCheck });
    await submit(TEXT);
    down = true;
    await submit(`${TEXT} Danke.`);
    expect(screen.getByText(/sobre el texto que enviaste antes/)).toBeInTheDocument();
    expect(screen.getByText(ORDER.hint)).toBeInTheDocument();
    await soon();
    expect(screen.getByText(/sobre el texto que enviaste antes/).closest('[role="status"]')).toHaveFocus();
    await press("Show fixes");
    await soon();
    expect(screen.getByRole("heading", { name: "Fixes" })).toHaveFocus();
    await press("Finish block");
    // The line is about the text submitted last, which was not checked.
    expect(onDone).toHaveBeenCalledWith("11 words, not checked");
  });

  it.each([
    ["on", createSettingsStore({ offlineMode: true }), /no se ha enviado nada. La corrección/],
    ["unreadable", { ...createSettingsStore(), get: () => Promise.reject(new Error("x")) }, /leer tus ajustes/],
  ])("sends nothing when offline mode is %s, and still keeps the text", async (_name, settings, message) => {
    const ai = coach();
    const check = vi.fn(async () => []);
    const { services } = setup({ ai, grammarCheck: { check }, settings });
    await submit(TEXT);
    expect(ai.calls).toHaveLength(0);
    expect(check).not.toHaveBeenCalled();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(await attempts(services)).toEqual([expect.objectContaining({ response: TEXT, feedback: null })]);
  });

  it("says before writing that offline mode will not check the text", async () => {
    await act(async () => void setup({ settings: createSettingsStore({ offlineMode: true }) }));
    const notice = /La corrección necesita conexión, así que tu texto se guardaría/;
    expect(screen.getByText(notice)).toBeInTheDocument();
    // Once submitted, the message about the submit takes its place.
    await submit(TEXT);
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it("says when the mistakes cannot be logged", async () => {
    const services = createFakeServices();
    setup({ errors: { ...services.errors, add: () => Promise.reject(new Error("full")) } });
    await submit(TEXT);
    expect(screen.getByRole("alert")).toHaveTextContent("lista de errores");
  });
});

describe("WriteBlock: a typed text is never lost", () => {
  it("is saved in NFC when the block is left before submitting, once", async () => {
    const { services, unmount } = setup();
    type("Tu\u0308r");
    await act(async () => void unmount());
    expect(await attempts(services)).toEqual([expect.objectContaining({ response: "T\u00fcr", feedback: null })]);
  });

  it("is saved when the block is finished without submitting, once", async () => {
    const { services, unmount } = setup();
    type(TEXT);
    await press("Finish block");
    await act(async () => void unmount());
    expect(await attempts(services)).toHaveLength(1);
  });

  it("is saved again when it was edited after the check", async () => {
    const { services, unmount } = setup();
    await submit(TEXT);
    type(`${TEXT} Neu.`);
    await act(async () => void unmount());
    expect((await attempts(services)).at(-1)).toMatchObject({ response: `${TEXT} Neu.`, feedback: null });
  });

  it.each(["left", "finished"])("stops waiting when the block is %s during a slow check", async (how) => {
    const slow = slowCoach();
    const { services, unmount, onDone } = setup({ ai: slow.ai });
    const add = vi.spyOn(services.errors, "add");
    await submit(TEXT);
    if (how === "finished") await press("Finish block");
    else await act(async () => void unmount());
    expect(slow.signals[0]?.aborted).toBe(true);
    await slow.answer([ORDER]);
    expect(add).not.toHaveBeenCalled();
    expect(await attempts(services)).toEqual([expect.objectContaining({ response: TEXT, feedback: null })]);
    if (how === "finished") expect(onDone).toHaveBeenCalledWith("10 words, not checked");
  });

  it("sends nothing when the block is left while the settings are read", async () => {
    let read: (on: boolean) => void = () => {};
    const slow = new Promise<boolean>((resolve) => (read = resolve));
    const ai = coach();
    const check = vi.fn(async () => []);
    const settings = { ...createSettingsStore(), get: () => slow } as unknown as Services["settings"];
    const { unmount } = setup({ ai, grammarCheck: { check }, settings });
    await submit(TEXT);
    await act(async () => void unmount());
    await act(async () => read(false));
    expect(ai.calls).toHaveLength(0);
    expect(check).not.toHaveBeenCalled();
  });

  it("works in StrictMode, which mounts the block twice", async () => {
    const { props, unmount } = setup();
    unmount();
    render(
      <StrictMode>
        <WriteBlock {...props} />
      </StrictMode>,
    );
    await submit(TEXT);
    expect(items()).toHaveLength(2);
  });
});

describe("WriteBlock: an error log that does not return", () => {
  it("says so after the limit", async () => {
    const errors = createErrorLog();
    const add = vi.fn(() => new Promise<never>(() => {}));
    errors.add = add;
    setup({ errors, ai: coach([ORDER]) });
    type(TEXT);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await press(/Ctrl\+Enter/);
    await vi.waitFor(() => expect(add).toHaveBeenCalled());
    await wait(SAVE_LIMIT_MS);
    expect(screen.getByText(WRITE_TEXT.errorsNotSaved.es)).toBeInTheDocument();
    vi.useRealTimers();
  });
});

describe("WriteBlock: unconfirmed mistakes", () => {
  // A is the word order, B the day. Two suggestions from a grammar rule: the kind of A is agreed,
  // the form is not.
  const A = match(TEXT, "ich muss arbeiten", "ich arbeiten muss");
  const UNSURE_A = { ...A, replacements: ["ich arbeiten muss", "ich arbeite"] };
  const B = match(TEXT, "Dienstak", "Dienstag", "TYPOS");
  const DAY: CoachOutput["errors"][number] = { ...ORDER, wrong: "Dienstak", right: "Dienstag", tag: "spelling" };
  const MORE = `${TEXT} Danke.`;

  function checker(first: GrammarMatch[] | Error) {
    const tool = createFakeGrammarCheck();
    let now = first;
    tool.check = async () => {
      if (now instanceof Error) throw now;
      return now;
    };
    return { tool, next: (matches: GrammarMatch[]) => (now = matches) };
  }
  const logged = async (services: Services) => {
    await soon();
    return (await services.errors.list()).map((e) => [e.wrong, e.unconfirmed === true]);
  };
  const first = async (matches: GrammarMatch[] | Error, ai = coach([ORDER], [ORDER, DAY])) => {
    const check = checker(matches);
    const view = setup({ grammarCheck: check.tool, ai });
    await soon();
    await submit(TEXT);
    await soon();
    return { ...view, ...check, ai };
  };

  it("keeps one entry when an unconfirmed mistake is sure on the next check", async () => {
    const { services, next } = await first([UNSURE_A], coach([ORDER], [ORDER]));
    next([A]);
    await submit(MORE);
    expect(await logged(services)).toEqual([[ORDER.wrong, true]]);
  });

  it("does not add an unchanged unconfirmed mistake again beside a new sure one", async () => {
    const { services, next } = await first([UNSURE_A]);
    next([UNSURE_A, B]);
    await submit(MORE);
    expect(await logged(services)).toEqual([[ORDER.wrong, true], [DAY.wrong, false]]);
  });

  it("remembers what it logged after the block is opened again", async () => {
    const view = await first([UNSURE_A], coach([ORDER]));
    view.container.remove();
    setup({ grammarCheck: view.tool, ai: coach([ORDER, DAY]) }, { services: { ...view.services, grammarCheck: view.tool, ai: coach([ORDER, DAY]) } });
    await soon();
    view.next([A, B]);
    await submit(MORE);
    expect(await logged(view.services)).toEqual([[ORDER.wrong, true], [DAY.wrong, false]]);
  });

  it.each([
    ["the grammar check", new Error("down"), [ORDER]],
    ["the Coach", [UNSURE_A], aiError("network")],
  ] as const)("logs from the retry of the same text when %s was missing", async (_name, matches, reply) => {
    const { services, next } = await first(matches as GrammarMatch[] | Error, coach(reply as never, [ORDER]));
    expect(await logged(services)).toEqual([]);
    next([UNSURE_A]);
    await submit(TEXT);
    expect(await logged(services)).toEqual([[ORDER.wrong, true]]);
  });

  it.each(["writing", "practiceWriting"] as const)(
    "does not log again what the other writing state (%s first) logged for this task today",
    async (earlier) => {
      const services = createFakeServices();
      services.grammarCheck = checker([UNSURE_A, B]).tool;
      services.ai = coach([ORDER, DAY], [ORDER, DAY]);
      const session = () => setup({}, { services }).container;
      const practice = () =>
        render(<Practice services={services} sublevel={sublevel} task={task} l1="es" onDone={() => {}} />).container;
      const order = earlier === "writing" ? [session, practice] : [practice, session];
      for (const open of order) {
        const shown = open();
        await soon();
        await submit(TEXT);
        await soon();
        cleanup();
        shown.remove();
      }
      expect(await logged(services)).toHaveLength(2);
    },
  );
});

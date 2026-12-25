import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import { todaysLesson } from "@/engine/lesson";
import { createScriptedAiGateway, aiError } from "@/test/fakes/ai-gateway";
import { createFixedClock, type FixedClock } from "@/test/fakes/clock";
import { createFakeGrammarCheck } from "@/test/fakes/grammar-check";
import { createFakeServices } from "@/test/fakes/services";
import { createSettingsStore } from "@/test/fakes/stores";
import type { Services } from "./session/types";
import { WriteBlock } from "./session/WriteBlock";
import { Write } from "./Write";

const sublevel = getSublevel("A2.2");
// Fixed clock, nothing stored: what today's session would ask for.
const today = todaysLesson({ sublevel, clock: createFixedClock(), dailyMinutes: undefined, ledger: [], attempts: [] });
const planned = sublevel.writeTasks.find((t) => t.id === today.plan.writeTaskId)!;
/** The tasks the screen can offer on that day. */
const others = sublevel.writeTasks.filter((t) => t !== planned);
const [first, second] = others;
const TEXT = "Am Dienstak kann ich nicht kommen, weil ich muss arbeiten.";
const gateTask = sublevel.gate.tasks.find((t) => t.skill === "writing")!;

const soon = () => act(() => new Promise<void>((resolve) => setTimeout(resolve)));
const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const type = (value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Your text" }), { target: { value } });
const offered = () => within(screen.getByRole("list", { name: "Practice tasks" })).getAllByRole("button");

async function open(over: Partial<Services> = {}) {
  const services = { ...createFakeServices(), ...over };
  const view = render(<Write services={services} />);
  await soon();
  return { ...view, services, clock: services.clock as FixedClock };
}
const pickFirst = async () => {
  await act(async () => void fireEvent.click(offered()[0]!));
  await soon();
};
const writing = async (services: Services) =>
  (await services.ledger.list()).filter((entry) => entry.skill === "writing");

describe("Write", () => {
  it("lists the sublevel's tasks and the gate's writing format, never the gate's task", async () => {
    await open();
    expect(offered()).toHaveLength(others.length);
    expect(screen.getByRole("list", { name: "Gate writing format" })).toHaveTextContent(
      `${gateTask.format}, ${gateTask.skill === "writing" && gateTask.wordCount.min} to`,
    );
    expect(document.body.textContent).not.toContain(gateTask.instructions);
    expect(screen.getByText(/Nothing you write here counts as a gate result/)).toBeInTheDocument();
    expect(screen.getByText(/Nada de lo que escribas aquí cuenta/)).toBeInTheDocument();
    expect(screen.getByText(/You have not chosen a sublevel yet/)).toBeInTheDocument();
  });

  it("speaks of no missing choice once a sublevel is chosen, in the chosen language", async () => {
    const settings = createSettingsStore({ currentSublevelId: "A2.1", explanationLanguage: "es" });
    await open({ settings });
    expect(screen.getByRole("heading", { name: "Practice tasks, A2.1" })).toBeInTheDocument();
    expect(screen.queryByText(/Todavía no has elegido/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Extra practice/)).not.toBeInTheDocument();
  });

  it("leaves out written tasks, and says when all are written", async () => {
    const services = createFakeServices();
    const save = (taskId: string, response: string) =>
      services.attempts.save({ at: "2026-01-10T08:00:00.000Z", sublevelId: "A2.2", kind: "writing", taskId, response, feedback: null });
    await save(first!.id, TEXT);
    // Too short to have used the task up.
    await save(second!.id, "Hallo");
    const view = render(<Write services={services} />);
    await soon();
    expect(offered()).toHaveLength(others.length - 1);
    view.unmount();
    for (const task of sublevel.writeTasks) await save(task.id, TEXT);
    render(<Write services={services} />);
    await soon();
    expect(screen.getByText(/You have written every practice task/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Practice tasks" })).not.toBeInTheDocument();
  });

  it("shows corrections for a submitted text, and books the time under writing once", async () => {
    const ai = createScriptedAiGateway({
      coach: [{ errors: [{ wrong: "Am", right: "An", tag: "case", hint: "Schau.", rule: "r" }] }],
    });
    const { services, clock } = await open({ ai, grammarCheck: createFakeGrammarCheck() });
    await pickFirst();
    expect(screen.getByRole("timer")).toBeInTheDocument();
    type(TEXT);
    expect(screen.getByText(/^11 words|^10 words/)).toBeInTheDocument();
    clock.advance(120_000);
    await press(/Ctrl\+Enter/);
    expect(screen.getByRole("list", { name: "Corrections" })).toHaveTextContent("Am");
    await press("Finish practice");
    await soon();
    expect(screen.getByText(/^Practice done: \d+ words, 1 correction/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Write" })).toHaveFocus();
    expect(await writing(services)).toEqual([expect.objectContaining({ seconds: 120, sublevelId: "A2.2" })]);
    expect(await services.settings.get("openVisit")).toBeNull();
    expect(await services.settings.get("sessionProgress")).toBeUndefined();
    expect(offered()).toHaveLength(others.length - 1);
  });

  it("keeps the text and books the time when the screen is left early", async () => {
    const { services, clock, unmount } = await open();
    await pickFirst();
    type(TEXT);
    clock.advance(60_000);
    await act(async () => void unmount());
    await soon();
    expect((await services.attempts.list()).map((a) => a.response)).toEqual([TEXT]);
    expect(await writing(services)).toEqual([expect.objectContaining({ seconds: 60 })]);
    // Booked, so the next start has nothing to book again.
    expect(await services.settings.get("openVisit")).toBeNull();
  });

  it("books nothing when nothing was written", async () => {
    const { services, clock, unmount } = await open();
    await pickFirst();
    clock.advance(60_000);
    await act(async () => void unmount());
    await soon();
    expect(await writing(services)).toEqual([]);
  });

  it("leaves out the time the window was hidden", async () => {
    const { services, clock, unmount } = await open();
    await pickFirst();
    type(TEXT);
    clock.advance(30_000);
    const state = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")!;
    const become = (value: string) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    become("hidden");
    clock.advance(100_000);
    become("visible");
    clock.advance(10_000);
    Object.defineProperty(document, "visibilityState", state);
    await act(async () => void unmount());
    await soon();
    expect(await writing(services)).toEqual([expect.objectContaining({ seconds: 40 })]);
  });

  it("says so when the Coach cannot be used, and offers another try", async () => {
    const ai = createScriptedAiGateway({ coach: [aiError("no-key")] });
    await open({ ai, grammarCheck: createFakeGrammarCheck(new Error("down")) });
    await pickFirst();
    type(TEXT);
    await press(/Ctrl\+Enter/);
    expect(screen.getByText(/No key is saved for the AI provider/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try again/ })).toBeInTheDocument();
  });

  it("warns when the text cannot be saved", async () => {
    const base = createFakeServices().attempts;
    await open({ attempts: { ...base, save: () => Promise.reject(new Error("full")) } });
    await pickFirst();
    type(TEXT);
    await press("Finish practice");
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Your text could not be saved.");
    expect(screen.queryByText(/^Practice done/)).not.toBeInTheDocument();
  });

  it("says why nothing can be shown, and tries again", async () => {
    const services = createFakeServices();
    const list = services.attempts.list;
    services.attempts.list = () => Promise.reject(new Error("disk"));
    render(<Write services={services} />);
    await soon();
    expect(screen.getByRole("alert")).toHaveTextContent("The writing tasks could not be loaded.");
    expect(screen.getByRole("alert")).toHaveTextContent("No se han podido cargar");
    services.attempts.list = list;
    await press("Try again");
    await soon();
    expect(offered().length).toBeGreaterThan(0);
  });

  const CORRECTION = { wrong: "Am", right: "An", tag: "case" as const, hint: "Schau.", rule: "r" };
  const checking = () => {
    const ai = createScriptedAiGateway({ coach: Array(4).fill({ errors: [CORRECTION] }) });
    // Both checkers agree, so the mistake is sure and goes into the error log.
    const grammarCheck = createFakeGrammarCheck([
      { offset: 0, length: 2, replacements: ["An"], ruleId: "R", categoryId: "GRAMMAR", message: "m" },
    ]);
    return { ...createFakeServices(), ai, grammarCheck };
  };
  const session = (services: Services) =>
    render(
      <WriteBlock
        block={{ kind: "write", minutes: planned.minutes, done: false }}
        plan={{ ...today.plan, writeTaskId: planned.id }}
        sublevel={sublevel}
        l1="en"
        services={services}
        paused={false}
        secondsDone={0}
        onDone={() => {}}
      />,
    );
  const practise = async (services: Services, text: string) => {
    const view = render(<Write services={services} />);
    await soon();
    await pickFirst();
    type(text);
    await soon();
    return view;
  };

  it("leaves the session's feedback, resubmit count and logging alone", async () => {
    const services = checking();
    let view = session(services);
    await soon();
    type(TEXT);
    await press(/Ctrl\+Enter/);
    await press("Show fixes");
    view.unmount();
    const before = await services.settings.get("writing");
    const logged = await services.errors.list();

    view = await practise(services, "Hallo");
    view.unmount();
    await soon();

    expect(await services.settings.get("writing")).toEqual(before);
    session(services);
    await soon();
    expect(screen.getByRole("heading", { name: "Fixes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ctrl\+Enter/ })).not.toBeInTheDocument();
    expect(await services.errors.list()).toEqual(logged);
    expect(logged).toHaveLength(1);
  });

  it("does not hand the session what was done in practice before it", async () => {
    const services = checking();
    const view = await practise(services, TEXT);
    await press(/Ctrl\+Enter/);
    await press("Show fixes");
    view.unmount();
    await soon();
    const practised = await services.settings.get("practiceWriting");
    expect(practised).toMatchObject({ taskId: first!.id, revealed: true, logged: true });

    session(services);
    await soon();
    type(TEXT);
    await press(/Ctrl\+Enter/);
    expect(screen.getByRole("button", { name: /Submit again/ })).toBeInTheDocument();
    expect(await services.settings.get("writing")).toMatchObject({ taskId: planned.id, checks: 1 });
    expect(await services.errors.list()).toHaveLength(2);
    expect(await services.settings.get("practiceWriting")).toEqual(practised);
  });

  it("offers no 'another day' for a short practice text, and names its own button", async () => {
    await open();
    await pickFirst();
    type("Hallo");
    expect(screen.queryByRole("button", { name: "Finish block" })).not.toBeInTheDocument();
    await press("Finish practice");
    await soon();
    expect(screen.getByText("Practice done: 1 word, not checked")).toBeInTheDocument();
  });

  it("names its own button when the text cannot be saved", async () => {
    const base = createFakeServices().attempts;
    await open({ attempts: { ...base, save: () => Promise.reject(new Error("full")) } });
    await pickFirst();
    type(TEXT);
    await press("Finish practice");
    expect(screen.getByText("Your text is not saved. Press “Finish practice” again to finish without it.")).toBeInTheDocument();
  });

  it("does not say all tasks are written while today's is still open", async () => {
    const services = createFakeServices();
    for (const task of others) {
      await services.attempts.save({ at: "2026-01-10T08:00:00.000Z", sublevelId: "A2.2", kind: "writing", taskId: task.id, response: TEXT, feedback: null });
    }
    render(<Write services={services} />);
    await soon();
    expect(screen.getByText(/The only task left is today's/)).toBeInTheDocument();
    expect(screen.queryByText(/You have written every practice task/)).not.toBeInTheDocument();
  });

  it("offers today's task once the session's write block is finished without it", async () => {
    const services = createFakeServices();
    for (const task of others) {
      await services.attempts.save({ at: "2026-01-10T08:00:00.000Z", sublevelId: "A2.2", kind: "writing", taskId: task.id, response: TEXT, feedback: null });
    }
    await services.settings.set("sessionProgress", {
      day: today.plan.day,
      sublevelId: "A2.2",
      blockIndex: today.plan.blocks.length,
      secondsDone: 0,
    });
    render(<Write services={services} />);
    await soon();
    expect(offered()).toHaveLength(1);
    expect(screen.queryByText(/The only task left is today's/)).not.toBeInTheDocument();
  });

  it("makes the list afresh when a task is picked on a later day", async () => {
    const { clock } = await open();
    const read = vi.spyOn(clock, "localDay").mockReturnValue({ key: "2026-01-16", utcOffsetMinutes: 60 });
    await pickFirst();
    expect(screen.queryByRole("textbox", { name: "Your text" })).not.toBeInTheDocument();
    expect(offered().length).toBeGreaterThan(0);
    read.mockRestore();
  });

  it("puts no paragraph inside a task's button", async () => {
    await open();
    expect(offered().some((button) => button.textContent?.includes("grammar"))).toBe(true);
    for (const button of offered()) expect(button.querySelector("p")).toBeNull();
  });

  it("marks tasks whose grammar has not been taught yet, and no others", async () => {
    const marked = () => offered().filter((b) => b.textContent!.includes("grammar you have not had yet"));
    const view = await open();
    expect(marked().length).toBeGreaterThan(0);
    view.unmount();
    // A grammar lesson on many earlier days: every point is taught.
    const services = createFakeServices();
    for (let day = 1; day <= sublevel.grammar.length; day++) {
      const startedAt = new Date(Date.UTC(2025, 10, day, 9)).toISOString();
      await services.ledger.append({ startedAt, seconds: 600, sublevelId: "A2.2", skill: "grammar" });
    }
    render(<Write services={services} />);
    await soon();
    expect(marked()).toHaveLength(0);
    expect(offered().length).toBeGreaterThan(0);
  });

  it("says so in a region that was there before", async () => {
    await open();
    const region = screen.getByTestId("done-line");
    expect(region).toHaveAttribute("role", "status");
    await pickFirst();
    await press("Finish practice");
    await soon();
    expect(screen.getByTestId("done-line")).toBe(region);
  });

  it("says when practice time no longer counts today", async () => {
    const { services, clock } = await open();
    await pickFirst();
    expect(screen.queryByText(/no longer counts/)).not.toBeInTheDocument();
    clock.advance(2 * first!.minutes * 60_000);
    // Any change of the window is looked at like a heartbeat; the gap itself is not time on task.
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await soon();
    expect(screen.queryByText(/no longer counts/)).not.toBeInTheDocument();
    await act(async () => {
      await services.ledger.append({ startedAt: clock.now().toISOString(), seconds: 2 * first!.minutes * 60, sublevelId: "A2.2", skill: "writing" });
    });
    await press("Finish practice");
    await soon();
    await pickFirst();
    await soon();
    expect(screen.getByText(/no longer counts today/)).toBeInTheDocument();
  });

  it("recovers a practice draft that a closed window left behind", async () => {
    const services = createFakeServices();
    await services.settings.set("practiceWriting", {
      day: "2026-01-15", sublevelId: "A2.2", taskId: first!.id, at: "2026-01-15T08:00:00.000Z",
      draft: TEXT, checks: 0, revealed: false, logged: false,
    });
    render(<Write services={services} />);
    await soon();
    expect((await services.attempts.list()).map((a) => a.response)).toEqual([TEXT]);
  });

  it("says what to do when the stored sublevel cannot be read", async () => {
    const services = createFakeServices();
    const get = services.settings.get;
    const damaged = Object.assign(new Error("Malformed"), { name: "MalformedRowError" });
    services.settings.get = (key) => (key === "currentSublevelId" ? Promise.reject(damaged) : get(key));
    render(<Write services={services} />);
    await soon();
    expect(screen.getByRole("alert")).toHaveTextContent("Open Placement and choose it again.");
  });

  it("brings a practice text back from the practice state when it could not be stored", async () => {
    const base = createFakeServices().attempts;
    const view = await open({ attempts: { ...base, save: () => Promise.reject(new Error("full")) } });
    await pickFirst();
    type(TEXT);
    await soon();
    view.unmount();
    await soon();
    render(<Write services={view.services} />);
    await soon();
    await pickFirst();
    expect(screen.getByRole("textbox", { name: "Your text" })).toHaveValue(TEXT);
  });

  it("says that storage is not connected", () => {
    render(<Write />);
    expect(screen.getByText(/storage is not connected/)).toBeInTheDocument();
  });
});

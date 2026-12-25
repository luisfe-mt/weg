import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { getSublevel } from "@/content/curriculum";
import { createScriptedAiGateway, aiError } from "@/test/fakes/ai-gateway";
import type { FixedClock } from "@/test/fakes/clock";
import { createFakeGrammarCheck } from "@/test/fakes/grammar-check";
import { createFakeServices } from "@/test/fakes/services";
import { createSettingsStore } from "@/test/fakes/stores";
import type { Services } from "./session/types";
import { Write } from "./Write";

const sublevel = getSublevel("A2.2");
const [first, second] = sublevel.writeTasks;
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
    expect(offered()).toHaveLength(sublevel.writeTasks.length);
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
    expect(offered()).toHaveLength(sublevel.writeTasks.length - 1);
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
    await press("Finish block");
    await soon();
    expect(screen.getByText(/^Practice done: \d+ words, 1 correction/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Write" })).toHaveFocus();
    expect(await writing(services)).toEqual([expect.objectContaining({ seconds: 120, sublevelId: "A2.2" })]);
    expect(await services.settings.get("openVisit")).toBeNull();
    expect(await services.settings.get("sessionProgress")).toBeUndefined();
    expect(offered()).toHaveLength(sublevel.writeTasks.length - 1);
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
    await press("Finish block");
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

  it("says that storage is not connected", () => {
    render(<Write />);
    expect(screen.getByText(/storage is not connected/)).toBeInTheDocument();
  });
});

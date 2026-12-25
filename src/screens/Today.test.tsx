import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionPlan } from "@/ports/session";
import { listSublevels } from "@/content/curriculum";
import { partnerCard } from "../content/partner-card";
import { createFakeServices } from "@/test/fakes/services";
import { Today } from "./Today";
import { SAVE_LIMIT_MS } from "./session/record";
import { createLedgerStore as createSqlLedger } from "@/adapters/sqlite/ledger-store";
import type { LedgerStore } from "@/ports/ledger-store";
import { createFixedClock, type FixedClock } from "@/test/fakes/clock";
import { createLedgerStore } from "@/test/fakes/stores";
import { createTestDb } from "@/adapters/sqlite/test-db";

// The fake clock stands at 15 Jan 2026, 10:00 local.
const DAY = "2026-01-15";
const SUBLEVEL = { id: "A2.2", hoursBudget: 100 } as const;

function plan(done = 0): SessionPlan {
  const blocks = [
    ["srs", 17],
    ["grammar", 12],
    ["input", 25],
    ["speak", 11],
    ["write", 10],
  ] as const;
  return {
    day: DAY,
    sublevelId: "A2.2",
    lessonIndex: 1,
    themeId: "wohnen",
    blocks: blocks.map(([kind, minutes], i) => ({ kind, minutes, done: i < done })),
  };
}

async function servicesWith(hours: number, sublevelId = "A2.2") {
  const services = createFakeServices();
  if (hours) {
    await services.ledger.append({ startedAt: "2026-01-10T08:00:00.000Z", seconds: hours * 3600, sublevelId, skill: "srs" });
  }
  return services;
}

function show(props: Partial<Parameters<typeof Today>[0]>) {
  const onStart = vi.fn();
  render(<Today plan={plan()} sublevel={SUBLEVEL} onStart={onStart} {...props} />);
  return onStart;
}

const GATE = /gate of this sublevel is unlocked/;

describe("Today", () => {
  it("shows the sublevel, the hours, the five blocks and one focused Start button", async () => {
    const services = await servicesWith(42.9);
    await services.ledger.append({ startedAt: "2026-01-11T08:00:00.000Z", seconds: 36000, sublevelId: "A2.1", skill: "srs" });
    const onStart = show({ services });

    const start = await screen.findByRole("button", { name: "Start" });
    expect(screen.getByRole("heading", { name: "Sublevel A2.2" })).toBeInTheDocument();
    expect(screen.getByText("42 of 100 hours")).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", { name: "Hours done in this sublevel" });
    expect(bar).toHaveAttribute("aria-valuetext", "42 of 100 hours");
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    const blocks = within(screen.getByRole("list", { name: "Today's blocks" })).getAllByRole("listitem");
    expect(blocks.map((b) => b.textContent)).toEqual([
      "Words17 min",
      "Grammar12 min",
      "Reading25 min",
      "Speaking11 min",
      "Writing10 min",
    ]);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    // A focused button is what Enter presses.
    expect(start).toHaveFocus();
    fireEvent.click(start);
    expect(onStart).toHaveBeenCalledOnce();
    expect(screen.queryByText(GATE)).not.toBeInTheDocument();
  });

  it("starts from nothing on the first day", async () => {
    show({ services: await servicesWith(0) });
    expect(await screen.findByRole("button", { name: "Start" })).toBeEnabled();
    expect(screen.getByText("0 of 100 hours")).toBeInTheDocument();
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ transform: "translateX(-100%)" });
  });

  it.each([
    ["inside block 1", 0, { day: DAY, sublevelId: "A2.2", blockIndex: 0, secondsDone: 30 }],
    ["at the start of block 2", 0, { day: DAY, sublevelId: "A2.2", blockIndex: 1, secondsDone: 0 }],
    ["with a block marked done in the plan", 1, undefined],
  ])("offers Resume to a learner who stopped %s", async (_, done, progress) => {
    const services = await servicesWith(1);
    if (progress) await services.settings.set("sessionProgress", progress);
    const onStart = show({ services, plan: plan(done) });

    const resume = await screen.findByRole("button", { name: "Resume" });
    expect(resume).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
    fireEvent.click(resume);
    expect(onStart).toHaveBeenCalledOnce();
  });

  it.each([
    ["from another day", { day: "2026-01-14", sublevelId: "A2.2", blockIndex: 2, secondsDone: 60 }],
    ["for another sublevel", { day: DAY, sublevelId: "A2.1", blockIndex: 2, secondsDone: 60 }],
    ["with no time spent", { day: DAY, sublevelId: "A2.2", blockIndex: 0, secondsDone: 0 }],
  ])("offers Start when the saved progress is %s", async (_, progress) => {
    const services = await servicesWith(1);
    await services.settings.set("sessionProgress", progress);
    show({ services });
    expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
  });

  it("is calm once today's session is finished", async () => {
    show({ services: await servicesWith(1), plan: plan(5) });
    expect(await screen.findByText("Today's session is done.")).toBeInTheDocument();
    expect(screen.getByText("La sesión de hoy está hecha.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Today's session is done.");
    expect(screen.getByText("Words").parentElement).toHaveTextContent("17 min, done");
    expect(document.body).not.toHaveTextContent(/streak|points|badge|congrat|missed/i);
  });

  it.each([
    [89.99, false],
    [90, true],
    [120, true],
  ])("after %s hours of 100, says the gate is unlocked: %s", async (hours, unlocked) => {
    show({ services: await servicesWith(hours) });
    await screen.findByRole("button", { name: "Start" });
    expect(screen.queryByText(GATE) !== null).toBe(unlocked);
    // Saying so adds nothing to press.
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(Number(screen.getByRole("progressbar").getAttribute("aria-valuenow"))).toBeLessThanOrEqual(100);
  });

  it("explains in the language the learner chose", async () => {
    const services = await servicesWith(95);
    await services.settings.set("explanationLanguage", "es");
    show({ services });
    expect(await screen.findByText(/está desbloqueada/)).toBeInTheDocument();
    expect(screen.queryByText(GATE)).not.toBeInTheDocument();
  });

  it("says it is loading while storage has not answered", async () => {
    const services = createFakeServices();
    services.ledger.list = () => new Promise(() => {});
    show({ services });
    expect(screen.getByRole("status")).toHaveTextContent("Loading today's session…Cargando la sesión de hoy…");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps loading until the plan is handed in", async () => {
    show({ services: createFakeServices(), plan: undefined });
    // Lets the reads of the in-memory stores finish, so only the plan is missing.
    await act(() => new Promise((done) => setTimeout(done)));
    expect(screen.getByRole("status")).toHaveTextContent("Loading today's session…");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("reports a storage failure instead of hiding it", async () => {
    const services = createFakeServices();
    services.ledger.list = () => Promise.reject(new Error("disk full"));
    show({ services });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your progress could not be read. Try again, or restart Weg.");
    expect(alert).toHaveTextContent("No se ha podido leer tu progreso. Inténtalo otra vez o reinicia Weg.");
    expect(alert).toHaveTextContent("Error: disk full");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("reads the progress again on Try again, and asks for the plan again", async () => {
    const services = createFakeServices();
    const list = services.ledger.list;
    services.ledger.list = () => Promise.reject(new Error("disk full"));
    const onRetry = vi.fn();
    show({ services, onRetry });
    await screen.findByRole("alert");
    services.ledger.list = list;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
  });

  it("says in plain words that a save did not finish", () => {
    show({ error: "SaveLost: A save did not finish in time.", plan: undefined, onRetry: () => {} });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Saving did not finish, so your last changes may be missing.");
    expect(alert).toHaveTextContent("No se ha terminado de guardar, así que pueden faltar tus últimos cambios.");
    expect(alert).not.toHaveTextContent("SaveLost");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("says what to do about stored entries that could not be read", async () => {
    const services = { ...createFakeServices(), damaged: () => ["cards", "ledger"] };
    show({ services });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Nothing was deleted.");
    expect(alert).toHaveTextContent("copy the folder io.github.luisfe-mt.weg");
    expect(alert).toHaveTextContent("No se ha borrado nada.");
    expect(alert).toHaveTextContent("cards, ledger");
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
  });

  it("says what to do when the stored sublevel cannot be read", () => {
    show({ error: "SublevelUnreadable: Malformed row", plan: undefined, onRetry: () => {} });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Open Placement and choose it again.");
    expect(alert).toHaveTextContent("Abre Placement y vuelve a elegirlo.");
    expect(alert).not.toHaveTextContent("Malformed");
  });

  it("reports why today's session could not be built", () => {
    show({ error: "curriculum/A2.2.json is invalid", plan: undefined });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Today's session could not be built.");
    expect(alert).toHaveTextContent("curriculum/A2.2.json is invalid");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers another try after an error, in the chosen language only", async () => {
    const services = createFakeServices();
    await services.settings.set("explanationLanguage", "es");
    const onRetry = vi.fn();
    show({ services, error: "database is locked", plan: undefined, onRetry });
    await screen.findByText("No se ha podido preparar la sesión de hoy.");
    await vi.waitFor(() => expect(screen.queryByText("Today's session could not be built.")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("reads the stored progress again when the plan is rebuilt", async () => {
    const services = await servicesWith(1);
    const onStart = vi.fn();
    const view = render(<Today services={services} plan={plan()} sublevel={SUBLEVEL} onStart={onStart} />);
    await screen.findByRole("button", { name: "Start" });
    await services.settings.set("sessionProgress", { day: DAY, sublevelId: "A2.2", blockIndex: 1, secondsDone: 0 });
    view.rerender(<Today services={services} plan={plan()} sublevel={SUBLEVEL} onStart={onStart} />);
    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("shows a disabled Start button and says why while no services are connected", () => {
    show({ services: undefined });
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    expect(screen.getByText(/storage is not connected/)).toBeInTheDocument();
    expect(screen.getByText(/el almacenamiento no está conectado/)).toBeInTheDocument();
  });
});

describe("the weekly conversation on Today", () => {
  // The second: the gate of A2.2 tests the first one.
  const scenario = listSublevels().find((s) => s.id === "A2.2")!.talkScenarios[1]!;
  const DONE = { name: "Done: we talked for 30 minutes" };

  it("is closed until asked for, then shows the card for both, and done adds 30 minutes once", async () => {
    const services = await servicesWith(1);
    show({ services });

    const summary = await screen.findByText("Weekly conversation");
    expect(screen.queryByRole("button", DONE)).not.toBeInTheDocument();
    fireEvent.click(summary);

    const partner = await screen.findByRole("region", { name: partnerCard.title });
    expect(partner).toHaveAttribute("lang", "de");
    // Each heading is followed by what it announces.
    const after = (heading: string) => within(partner).getByRole("heading", { name: heading }).nextElementSibling;
    expect(after(partnerCard.title)).toHaveTextContent(partnerCard.instruction);
    expect(after(partnerCard.yourRole)).toHaveTextContent(scenario.partnerRole);
    expect(after(partnerCard.otherRole)).toHaveTextContent(scenario.learnerRole);
    expect(within(partner).getByText(partnerCard.register[scenario.register])).toBeInTheDocument();
    expect(after(partnerCard.otherTask)).toHaveTextContent(scenario.situationDe!);
    expect(after(partnerCard.opening)).toHaveTextContent(`„${scenario.partnerOpening}“`);
    expect(after(partnerCard.facts)).toHaveTextContent(scenario.partnerFacts![0]!);
    for (const lang of ["en", "es"]) {
      const line = screen.getByText(lang === "en" ? /Show your partner/ : /Enseña a la otra persona/);
      expect(line).toHaveAttribute("lang", lang);
    }
    // Both languages until one is chosen.
    for (const lang of ["en", "es"] as const) {
      expect(screen.getByText(scenario.situation[lang])).toBeInTheDocument();
      expect(screen.getByText(scenario.goals[0]![lang])).toBeInTheDocument();
    }

    const status = screen.getByRole("status");
    expect(status).toBeEmptyDOMElement();
    screen.getByRole("button", DONE).focus();
    fireEvent.click(screen.getByRole("button", DONE));
    expect(await screen.findByText("This week's conversation is done.")).toBeInTheDocument();
    // The same live region, so that the text is announced.
    expect(status).toHaveTextContent("This week's conversation is done.");
    const title = screen.getByRole("heading", { name: "Weekly conversation: done" });
    expect(title.closest("summary")).toHaveFocus();
    expect(screen.queryByRole("button", DONE)).not.toBeInTheDocument();
    // The hours are read again: 1 h and 30 min of 100.
    expect((await services.ledger.list()).filter((e) => e.skill === "mensch")).toMatchObject([
      { seconds: 1800, sublevelId: "A2.2", day: DAY },
    ]);
  });

  it("counts the 30 minutes in the hours at once", async () => {
    const services = await servicesWith(1.5);
    show({ services });
    fireEvent.click(await screen.findByText("Weekly conversation"));
    fireEvent.click(await screen.findByRole("button", DONE));
    expect(await screen.findByText("2 of 100 hours")).toBeInTheDocument();
  });

  it("says so when it could not be saved, and offers the button again", async () => {
    const services = await servicesWith(1);
    await services.settings.set("explanationLanguage", "es");
    services.ledger.append = () => Promise.reject(new Error("database is locked"));
    show({ services });
    fireEvent.click(await screen.findByText("Weekly conversation"));
    fireEvent.click(await screen.findByRole("button", DONE));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se ha podido guardar.");
    expect(screen.getByRole("button", DONE)).toBeEnabled();
    expect(screen.queryByText("This could not be saved. Try again.")).not.toBeInTheDocument();
  });

  it("is not there before A2.1", async () => {
    show({ services: await servicesWith(1, "A1.2"), sublevel: { id: "A1.2", hoursBudget: 55 } });
    await screen.findByRole("button", { name: "Start" });
    expect(screen.queryByText("Weekly conversation")).not.toBeInTheDocument();
  });
});

describe("Today: a conversation whose save does not return", () => {
  const never = () => new Promise<never>(() => {});
  const limit = () => act(() => vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS));

  async function card(ledger: LedgerStore, clock: FixedClock) {
    show({ services: { ...createFakeServices(), ledger, clock } });
    fireEvent.click(await screen.findByText("Weekly conversation"));
    const done = () => screen.getByRole("button", { name: "Done: we talked for 30 minutes" });
    await screen.findByRole("button", { name: "Done: we talked for 30 minutes" });
    return done;
  }

  it("says so after the limit and lets the learner press again", async () => {
    const ledger = createLedgerStore();
    ledger.append = never;
    const done = await card(ledger, createFixedClock());
    vi.useFakeTimers();
    fireEvent.click(done());
    await limit();
    expect(screen.getByRole("alert")).toHaveTextContent("does not know yet whether this was saved");
    expect(done()).toBeEnabled();
    vi.useRealTimers();
  });

  it("counts the conversation once when the first save arrives after the second press", async () => {
    const clock = createFixedClock();
    const ledger = createSqlLedger(clock, createTestDb().db);
    const append = ledger.append;
    let arrive = () => {};
    ledger.append = (entry) =>
      new Promise<void>((resolve) => (arrive = () => void append(entry).then(resolve)));
    const done = await card(ledger, clock);
    vi.useFakeTimers();
    fireEvent.click(done());
    await limit();
    ledger.append = append;
    clock.advance(60_000);
    fireEvent.click(done());
    await limit();
    await act(async () => arrive());
    await limit();
    expect((await ledger.list()).filter((e) => e.skill === "mensch")).toHaveLength(1);
    vi.useRealTimers();
  });
});

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeServices } from "@/test/fakes/services";
import { Progress } from "./Progress";

// The fake clock stands on Thursday 15 Jan 2026.
const region = (name: string) => screen.getByRole("region", { name });

describe("Progress", () => {
  it("shows hours, this week's patterns, gate practice scores and the exports, but no German forms", async () => {
    const services = createFakeServices();
    await services.ledger.append({ startedAt: "2026-01-14T08:00:00.000Z", seconds: 5400, sublevelId: "A2.2", skill: "srs" });
    await services.ledger.append({ startedAt: "2026-01-07T08:00:00.000Z", seconds: 600, sublevelId: "A2.2", skill: "writing" });
    const entry = { at: "2026-01-14T08:00:00.000Z", sublevelId: "A2.2", wrong: "mit der", right: "mit dem" } as const;
    await services.errors.add([
      { ...entry, source: "coach", tags: ["case"] },
      { ...entry, source: "coach", tags: ["case"], right: "", unconfirmed: true },
      { ...entry, source: "drill", tags: ["word-order"], grammarPointId: "g-subordinate-weil" },
    ]);
    await services.gates.save({
      at: "2026-01-10T10:00:00.000Z",
      sublevelId: "A2.1",
      totalPercent: 72.9,
      outcome: "pass",
      scores: [],
    });
    render(<Progress services={services} />);

    await screen.findByRole("region", { name: "Hours per skill per week" });
    const hours = region("Hours per skill per week");
    expect(hours).toHaveTextContent("This week");
    expect(hours).toHaveTextContent(/Words.*1 h 30 min/);
    expect(hours).toHaveTextContent("Week of 2026-01-05");
    expect(hours).toHaveTextContent(/Writing.*10 min/);
    const patterns = within(region("Error patterns this week")).getAllByRole("listitem");
    expect(patterns[0]).toHaveTextContent("Case: 2 mistakes (1 of them without a sure correction)");
    expect(patterns[0]).toHaveTextContent("Caso: 2 errores (1 sin una corrección segura)");
    expect(patterns[1]).toHaveTextContent("Grammar point: Subordinate clauses with weil: 1 mistake");
    expect(region("Gate results")).toHaveTextContent("A2.1, 2026-01-10: practice score 72%, passed");
    expect(screen.queryByText(/mit de[mr]/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export all data (JSON)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Export words to Anki" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
  });

  it("says in the chosen language that there is nothing yet, and shows no empty sections", async () => {
    const services = createFakeServices();
    await services.settings.set("explanationLanguage", "es");
    render(<Progress services={services} />);

    expect(await screen.findByText(/Todavía no hay nada que mostrar/)).toBeInTheDocument();
    expect(screen.queryByText(/There is nothing to show yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export all data (JSON)" })).toBeInTheDocument();
  });

  it("leaves out gate results when there are none", async () => {
    const services = createFakeServices();
    await services.ledger.append({ startedAt: "2026-01-14T08:00:00.000Z", seconds: 60, sublevelId: "A2.2", skill: "srs" });
    render(<Progress services={services} />);

    expect(await screen.findByRole("region", { name: "Error patterns this week" })).toHaveTextContent(
      "No mistakes noted this week.",
    );
    expect(screen.queryByRole("region", { name: "Gate results" })).not.toBeInTheDocument();
  });

  it("says less than a minute rather than 0 min, in both languages", async () => {
    const services = createFakeServices();
    await services.ledger.append({ startedAt: "2026-01-14T08:00:00.000Z", seconds: 59, sublevelId: "A2.2", skill: "srs" });
    render(<Progress services={services} />);

    const hours = await screen.findByRole("region", { name: "Hours per skill per week" });
    expect(hours).toHaveTextContent("less than 1 min");
    expect(hours).toHaveTextContent("menos de 1 min");
    expect(hours).not.toHaveTextContent("0 min");
  });

  it("lists the 8 most recent weeks", async () => {
    const services = createFakeServices();
    // Nine Wednesdays, the last one in the current week.
    for (let back = 0; back < 9; back++) {
      const startedAt = new Date(Date.parse("2026-01-14T08:00:00.000Z") - back * 7 * 86_400_000).toISOString();
      await services.ledger.append({ startedAt, seconds: 60, sublevelId: "A2.2", skill: "srs" });
    }
    render(<Progress services={services} />);

    const hours = await screen.findByRole("region", { name: "Hours per skill per week" });
    const weeks = within(hours).getAllByRole("heading", { level: 3 });
    expect(weeks).toHaveLength(8);
    expect(weeks[0]).toHaveTextContent("This week");
    expect(weeks[7]).toHaveTextContent("Week of 2025-11-24");
  });

  it("lists gate results newest first", async () => {
    const services = createFakeServices();
    const result = { totalPercent: 70, outcome: "pass", scores: [] } as const;
    await services.gates.save({ ...result, scores: [], at: "2025-11-01T10:00:00.000Z", sublevelId: "A1.2" });
    await services.gates.save({ ...result, scores: [], at: "2026-01-10T10:00:00.000Z", sublevelId: "A2.1" });
    render(<Progress services={services} />);

    const gates = await screen.findByRole("region", { name: "Gate results" });
    const items = within(gates).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("A2.1, 2026-01-10");
    expect(items[1]).toHaveTextContent("A1.2, 2025-11-01");
  });

  it("says that stored entries were left out", async () => {
    const services = createFakeServices();
    services.damaged = () => ["ledger"];
    render(<Progress services={services} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Some stored entries could not be read");
    // Nothing readable is not the same as nothing done yet.
    expect(screen.queryByText(/There is nothing to show yet/)).not.toBeInTheDocument();
  });

  it("says that progress could not be read and reads again on request", async () => {
    const services = createFakeServices();
    vi.spyOn(services.ledger, "list").mockRejectedValueOnce(new Error("database is locked"));
    render(<Progress services={services} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/There is nothing to show yet/)).toBeInTheDocument();
  });

  it("says outside the app window that storage is missing", () => {
    render(<Progress />);
    expect(screen.getByText(/storage is not connected/)).toBeInTheDocument();
  });
});

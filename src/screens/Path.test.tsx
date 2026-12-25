import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GateStore, NewGateResult } from "@/ports/gate-store";
import { createFakeServices } from "@/test/fakes/services";
import { Path } from "./Path";

const sitting = (sublevelId: string, totalPercent: number, at: string): NewGateResult => ({
  sublevelId,
  totalPercent,
  at,
  outcome: "pass",
  scores: [],
});

/** Only what the screen calls. */
function gates(results: NewGateResult[]): GateStore {
  return {
    list: async () => results.map((r, i) => ({ ...r, id: String(i), scores: [] })),
    save: () => Promise.reject(new Error("not used")),
    rate: () => Promise.reject(new Error("not used")),
  };
}

const row = (id: string) => screen.getByRole("heading", { name: id }).closest("li")!;
const canDos = (id: string) => screen.getByLabelText(`What you can do after ${id}`);

describe("Path", () => {
  it("shows the eleven sublevels, the current one open in both languages, and starts nothing", async () => {
    const services = createFakeServices();
    render(<Path services={services} />);

    await screen.findByRole("list", { name: "Sublevels" });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
      ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "B2.3", "C1.1", "C1.2"],
    );
    expect(row("A2.2")).toHaveAttribute("aria-current", "step");
    expect(row("A2.2").querySelector("details")).toHaveAttribute("open");
    expect(row("B1.1").querySelector("details")).not.toHaveAttribute("open");
    expect(within(canDos("A2.2")).getByText(/I can explain a problem at an office counter/)).toBeInTheDocument();
    expect(within(canDos("A2.2")).getByText(/Puedo explicar un problema/)).toBeInTheDocument();
    expect(screen.getByText(/Hours left in A2\.2: 100\./)).toHaveAttribute("lang", "en");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/✓/)).not.toBeInTheDocument();
  });

  it("ticks the two passed gates of a learner at A2.2 with score and date, in the chosen language", async () => {
    const services = createFakeServices();
    await services.settings.set("currentSublevelId", "A1.2");
    await services.settings.set("explanationLanguage", "es");
    await services.ledger.append({ startedAt: "2026-01-10T08:00:00.000Z", seconds: 90 * 3600, sublevelId: "A2.2", skill: "srs" });
    services.gates = gates([
      sitting("A1.2", 72.9, "2025-09-01T10:00:00.000Z"),
      sitting("A2.1", 64, "2025-12-20T10:00:00.000Z"),
    ]);
    render(<Path services={services} />);

    await screen.findByRole("list", { name: "Sublevels" });
    expect(row("A1.2")).toHaveTextContent("✓ Superado, puntuación de práctica 72%, 2025-09-01");
    expect(row("A2.1")).toHaveTextContent("✓ Superado, puntuación de práctica 64%, 2025-12-20");
    expect(row("A1.1")).toHaveTextContent("Anterior a tu comienzo");
    expect(row("A2.2")).toHaveTextContent("Estás aquí");
    expect(row("B1.1")).toHaveTextContent("Todavía no está abierto");
    expect(row("B1.1")).not.toHaveTextContent("Not open yet");
    expect(screen.getByText(/La prueba final todavía no está en la aplicación/)).toBeInTheDocument();
    expect(within(canDos("A2.2")).queryByText(/I can explain a problem/)).not.toBeInTheDocument();
  });

  it("names the states in both languages until one is chosen", async () => {
    render(<Path services={createFakeServices()} />);

    await screen.findByRole("list", { name: "Sublevels" });
    expect(within(row("A2.2")).getByText("You are here")).toHaveAttribute("lang", "en");
    expect(within(row("A2.2")).getByText("Estás aquí")).toHaveAttribute("lang", "es");
  });

  it("says after a failed attempt that the test is not in the app, without asking for a retake", async () => {
    const services = createFakeServices();
    await services.ledger.append({ startedAt: "2026-01-10T08:00:00.000Z", seconds: 90 * 3600, sublevelId: "A2.2", skill: "srs" });
    services.gates = gates([{ ...sitting("A2.2", 40, "2026-01-12T10:00:00.000Z"), outcome: "fail" }]);
    render(<Path services={services} />);

    await screen.findByRole("list", { name: "Sublevels" });
    expect(screen.getByText(/The gate test is not in the app yet, so you cannot take it/)).toBeInTheDocument();
    expect(screen.queryByText(/Next step|retake|remedial/i)).not.toBeInTheDocument();
  });

  it("says so when stored entries could not be read, since hours or a pass may be missing", async () => {
    const services = createFakeServices();
    services.damaged = () => ["gate_results", "ledger"];
    render(<Path services={services} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Some stored entries could not be read");
    expect(alert).toHaveTextContent("No se han podido leer algunos datos guardados");
    expect(alert).toHaveTextContent("gate_results, ledger");
    expect(screen.getByRole("list", { name: "Sublevels" })).toBeInTheDocument();
  });

  it("says that the path could not be read and reads again on request", async () => {
    const services = createFakeServices();
    vi.spyOn(services.ledger, "list").mockRejectedValueOnce(new Error("database is locked"));
    render(<Path services={services} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("database is locked");
    expect(screen.queryByRole("list", { name: "Sublevels" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Sublevels" })).toBeInTheDocument();
  });

  it("says outside the app window that storage is missing", () => {
    render(<Path />);
    expect(screen.getByText(/storage is not connected/)).toBeInTheDocument();
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContentError, listSublevels } from "@/content/curriculum";
import { createFakeServices } from "@/test/fakes/services";
import { Placement } from "./Placement";

vi.mock("@/content/curriculum", async (importActual) => {
  const actual = await importActual<typeof import("@/content/curriculum")>();
  return { ...actual, listSublevels: vi.fn(actual.listSublevels) };
});

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const english = /pick the sublevel you want to start with/;
const spanish = /elige el subnivel/;

describe("Placement, once the learner has started", () => {
  it("is locked, so that no gate can be jumped over", async () => {
    const services = createFakeServices();
    await services.ledger.append({ startedAt: "2026-01-10T08:00:00.000Z", seconds: 60, sublevelId: "A2.2", skill: "srs" });
    render(<Placement services={services} />);

    await waitFor(() => expect(screen.getByRole("button", { name: "C1.2" })).toBeDisabled());
    expect(screen.getByText(/You have started, so this is locked/)).toBeInTheDocument();
  });
});

describe("Placement", () => {
  it("saves the picked sublevel, without using up the placement test", async () => {
    const services = createFakeServices();
    render(<Placement services={services} />);
    click("A2.2");
    expect(await screen.findByText("Saved. You start at A2.2.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A2.2" })).toHaveAttribute("aria-pressed", "true");
    expect(await services.settings.get("currentSublevelId")).toBe("A2.2");
    expect(await services.settings.get("placement")).toBeUndefined();
  });

  it("explains in both languages until the learner has chosen one", () => {
    render(<Placement />);
    expect(screen.getByText(english)).toHaveAttribute("lang", "en");
    expect(screen.getByText(spanish)).toHaveAttribute("lang", "es");
  });

  it("explains in the chosen language only", async () => {
    const services = createFakeServices();
    await services.settings.set("explanationLanguage", "es");
    render(<Placement services={services} />);
    await vi.waitFor(() => expect(screen.queryByText(english)).not.toBeInTheDocument());
    expect(screen.getByText(spanish)).toBeInTheDocument();
  });

  it("reports a failed save", async () => {
    const services = createFakeServices();
    services.settings.set = () => Promise.reject(new Error("disk full"));
    render(<Placement services={services} />);
    click("A1.1");
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
  });

  it("does not pretend to save without storage", () => {
    render(<Placement />);
    expect(screen.getByRole("button", { name: "A1.1" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("cannot be saved yet");
  });

  it("says so when the sublevels cannot be read", () => {
    vi.mocked(listSublevels).mockImplementationOnce(() => {
      throw new ContentError("curriculum/A2.2.json", "/order", "must be integer");
    });
    render(<Placement />);
    expect(screen.getByRole("alert")).toHaveTextContent("curriculum/A2.2.json: /order must be integer");
  });
});

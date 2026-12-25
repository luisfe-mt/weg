import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeServices } from "@/test/fakes/services";
import { YourData } from "./YourData";

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("Settings: your data", () => {
  it("says where each export went", async () => {
    render(<YourData services={createFakeServices()} l1="en" />);
    click("Export all data (JSON)");
    expect(await screen.findByText("Saved: weg-data.json")).toBeInTheDocument();
    click("Export words to Anki");
    expect(await screen.findByText("Saved: weg-anki.apkg")).toBeInTheDocument();
    expect(screen.getByText("Cards in the file: 0")).toBeInTheDocument();
  });

  it("says that an export failed, in both languages before one is picked", async () => {
    const services = createFakeServices();
    services.dataExport.json = vi.fn().mockRejectedValue(new Error("disk full"));
    render(<YourData services={services} />);
    click("Export all data (JSON)");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The export did not work.");
    expect(alert).toHaveTextContent("La exportación no ha funcionado.");
    expect(alert).toHaveTextContent("disk full");
  });
});

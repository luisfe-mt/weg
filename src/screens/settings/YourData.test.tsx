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

  it("words the result in Spanish", async () => {
    render(<YourData services={createFakeServices()} l1="es" />);
    click("Export words to Anki");
    expect(await screen.findByText("Guardado: weg-anki.apkg")).toBeInTheDocument();
    expect(screen.getByText("Tarjetas en el archivo: 0")).toBeInTheDocument();
  });

  it("says that an export failed, in both languages before one is picked", async () => {
    const services = createFakeServices();
    services.dataExport.json = vi.fn().mockRejectedValue(new Error("not-written"));
    render(<YourData services={services} />);
    click("Export all data (JSON)");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The export did not work.");
    expect(alert).toHaveTextContent("La exportación no ha funcionado.");
    expect(alert).toHaveTextContent("The file could not be written to the Downloads folder.");
    expect(alert).toHaveTextContent("No se ha podido escribir el archivo en la carpeta Descargas.");
    expect(alert).not.toHaveTextContent("not-written");
  });

  it("shows what an unexpected error said, without a path or a key", async () => {
    const services = createFakeServices();
    services.dataExport.json = vi
      .fn()
      .mockRejectedValue(new Error("disk I/O error\u202E key gsk_abcdefghijklmnopqrstuvwx at C:\\Users\\Ana Maria\\AppData\\weg.db"));
    render(<YourData services={services} l1="en" />);
    click("Export all data (JSON)");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("disk I/O error key […] at [path]");
    expect(alert.textContent).not.toMatch(/gsk_|Ana|AppData|\u202E/);
  });

  it.each([
    "C:\\Users\\O'Brien\\AppData\\weg.db",
    "//server/home/O'Brien/weg.db",
    "\\\\server\\home\\O'Brien\\weg.db",
  ])("leaves no part of the path %s", async (path) => {
    const services = createFakeServices();
    services.dataExport.json = vi.fn().mockRejectedValue(new Error(`cannot open ${path}`));
    render(<YourData services={services} l1="en" />);
    click("Export all data (JSON)");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("cannot open [path]");
    expect(alert.textContent).not.toMatch(/Brien|server|AppData/);
  });
});

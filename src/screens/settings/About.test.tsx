import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { version } from "../../../package.json";
import { About } from "./About";

afterEach(cleanup);

const open = () => fireEvent.click(screen.getByRole("button", { name: "Third-party licences" }));

describe("About in Settings", () => {
  it("shows the version and the data credits in both languages", () => {
    render(<About />);
    expect(screen.getByText(`Weg ${version}`)).toBeInTheDocument();
    for (const name of [/Wiktionary/, /Leipzig Corpora Collection \(CC BY 4\.0\)/, /OpenThesaurus/, /Deutsch im Blick/]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText(/own code is under the MIT/)).toHaveAttribute("lang", "en");
    expect(screen.getByText(/licencia MIT/)).toHaveAttribute("lang", "es");
  });

  it("shows the committed notices file when asked", async () => {
    render(<About l1="en" />);
    expect(screen.queryByLabelText("Third-party notices")).not.toBeInTheDocument();
    open();
    expect(await screen.findByLabelText("Third-party notices")).toHaveTextContent("# Third-party notices");
    open();
    expect(screen.queryByLabelText("Third-party notices")).not.toBeInTheDocument();
  });

  it("shows the notices as plain text", async () => {
    render(<About load={async () => "<b>not bold</b>"} />);
    open();
    const text = await screen.findByLabelText("Third-party notices");
    expect(text.textContent).toBe("<b>not bold</b>");
    expect(text.children).toHaveLength(0);
  });

  it("says when the notices cannot be read", async () => {
    render(<About l1="es" load={() => Promise.reject(new Error("gone"))} />);
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se han podido mostrar las licencias.");
  });
});

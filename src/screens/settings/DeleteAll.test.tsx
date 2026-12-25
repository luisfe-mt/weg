import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeDataExport } from "@/test/fakes/data-export";
import { DeleteAll } from "./DeleteAll";

function open(left: string[] = []) {
  const data = createFakeDataExport();
  data.deleteAll = vi.fn().mockResolvedValue(left);
  render(<DeleteAll data={data} l1="en" />);
  fireEvent.click(screen.getByRole("button", { name: "Delete all data…" }));
  const field = screen.getByRole("textbox");
  const type = (value: string) => fireEvent.change(field, { target: { value } });
  return { data, field, type, submit: () => fireEvent.submit(screen.getByRole("form")) };
}

describe("delete all data", () => {
  it("says what is lost and deletes only after the word is typed", async () => {
    const { data, field, type, submit } = open();
    expect(field).toHaveFocus();
    expect(screen.getByText(/It cannot be undone/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Delete everything" });
    type("delete");
    expect(confirm).toBeDisabled();
    submit();
    expect(data.deleteAll).not.toHaveBeenCalled();
    type("DELETE");
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Everything was deleted.");
    expect(data.deleteAll).toHaveBeenCalledOnce();
  });

  it("lists what is left when it fails halfway", async () => {
    const { type, submit } = open(["The file weg.db"]);
    type("DELETE");
    submit();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Not everything could be deleted.");
    expect(alert).toHaveTextContent("The file weg.db");
  });

  it("is left with Escape, and the focus goes back to the button", () => {
    const { data, field } = open();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete all data…" })).toHaveFocus();
    expect(data.deleteAll).not.toHaveBeenCalled();
  });
});

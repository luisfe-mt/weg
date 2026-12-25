import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Leftover } from "@/ports/data-export";
import { createFakeDataExport } from "@/test/fakes/data-export";
import { DeleteAll } from "./DeleteAll";

function open(left: Leftover[] = [], deleteAll = vi.fn().mockResolvedValue(left)) {
  const data = createFakeDataExport();
  data.deleteAll = deleteAll;
  data.restart = vi.fn().mockResolvedValue(undefined);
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
    expect(await screen.findByText("Your data in Weg was deleted. Weg restarts.")).toBeInTheDocument();
    expect(data.deleteAll).toHaveBeenCalledOnce();
  });

  it("says what stays", () => {
    open();
    expect(screen.getByText(/older provider address/)).toBeInTheDocument();
    expect(screen.getByText(/Recordings are in no export/)).toBeInTheDocument();
  });

  it("lists what is left and then offers only a restart", async () => {
    const { data, type, submit } = open([
      { kind: "file", name: "weg.db" },
      { kind: "old-keys", name: "" },
    ]);
    type("DELETE");
    submit();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Not everything could be deleted.");
    expect(dialog).toHaveTextContent("The file weg.db");
    expect(dialog).toHaveTextContent("API keys may remain");
    expect(dialog).toHaveTextContent("ends in .io.github.luisfe-mt.weg");
    expect(screen.getByRole("button", { name: "Restart now" })).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Restart now" })]);
    fireEvent.click(screen.getByRole("button", { name: "Restart now" }));
    expect(data.restart).toHaveBeenCalledOnce();
  });

  it("asks for no second try when only old keys are left", async () => {
    const { type, submit } = open([{ kind: "old-keys", name: "" }]);
    type("DELETE");
    submit();
    const dialog = await screen.findByRole("alertdialog");
    await screen.findByRole("button", { name: "Restart now" });
    expect(dialog).toHaveTextContent("Weg does not report it again.");
    expect(dialog).not.toHaveTextContent(/try once more|Not everything/);
  });

  it("does not promise silence about old keys when something else is left too", async () => {
    const { type, submit } = open([
      { kind: "key", name: "https://ai.example.org/v1" },
      { kind: "old-keys", name: "" },
    ]);
    type("DELETE");
    submit();
    const dialog = await screen.findByRole("alertdialog");
    await screen.findByRole("button", { name: "Restart now" });
    expect(dialog).toHaveTextContent("try once more");
    expect(dialog).not.toHaveTextContent("does not report");
  });

  it("says that old keys are not reported again when only a file failed besides", async () => {
    const { type, submit } = open([
      { kind: "file", name: "weg.db" },
      { kind: "old-keys", name: "" },
    ]);
    type("DELETE");
    submit();
    await screen.findByRole("button", { name: "Restart now" });
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Weg does not report it again.");
  });

  it("does not say that something was deleted when nothing was", async () => {
    const { type, submit } = open([], vi.fn().mockRejectedValue(new Error("No data folder.")));
    type("DELETE");
    submit();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Nothing was deleted.");
    expect(dialog).not.toHaveTextContent("Not everything");
  });

  it("is a dialog with the focus inside while the deletion runs", async () => {
    let finish!: (left: Leftover[]) => void;
    const running = new Promise<Leftover[]>((resolve) => (finish = resolve));
    const { type, submit } = open([], vi.fn().mockReturnValue(running));
    type("DELETE");
    submit();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Deleting your data.");
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    finish([{ kind: "file", name: "weg.db" }]);
    expect(await screen.findByRole("button", { name: "Restart now" })).toHaveFocus();
  });

  it("is left with Escape, and the focus goes back to the button", () => {
    const { data, field } = open();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete all data…" })).toHaveFocus();
    expect(data.deleteAll).not.toHaveBeenCalled();
  });
});

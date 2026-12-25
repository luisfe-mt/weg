import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** A gate or anchor sentence of five words or more, taken from the first sublevel. */
function gateSentence(): string {
  const tasks = read("curriculum/A1.1.json").gate.tasks as { material?: { text?: string } }[];
  const sentences = tasks.flatMap((t) => t.material?.text?.split(/(?<=[.!?])\s+|\n+/) ?? []);
  const found = sentences.find((s) => s.trim().split(/\s+/).length >= 5);
  if (!found) throw new Error("no gate sentence to copy");
  return found.trim();
}

describe("the leak check and the placement items", () => {
  it("rejects an item that copies a gate sentence", { timeout: 60_000 }, () => {
    const dir = mkdtempSync(path.join(tmpdir(), "weg-placement-"));
    const doc = read("curriculum/placement/placement.json");
    doc.items[0].prompt = gateSentence();
    const file = path.join(dir, "placement.json");
    writeFileSync(file, JSON.stringify(doc));
    try {
      expect(() => execFileSync(process.execPath, ["scripts/check-leaks.mjs", file], { stdio: "pipe" })).toThrow(/copies gate task/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

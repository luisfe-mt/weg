// @vitest-environment node
// Checks the engine purity rules in eslint.config.js, so loosening them fails a test.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();

async function ruleIds(code: string, filePath = "src/engine/probe.ts"): Promise<Array<string | null>> {
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.map((m) => m.ruleId) ?? [];
}

// The first call loads the ESLint config, which can take seconds on a busy machine.
describe("engine lint rules", { timeout: 30_000 }, () => {
  it.each([
    'import "react";',
    'import "react-dom/client";',
    'import { invoke } from "@tauri-apps/api/core";\nexport { invoke };',
    'import "../adapters/sqlite";',
    'import "@/adapters/sqlite";',
    'export * from "../adapters/sqlite";',
  ])("rejects %s", async (code) => {
    expect(await ruleIds(code)).toContain("no-restricted-imports");
  });

  it.each([
    "export const a = Date.now();",
    "export const a = new Date();",
    "export const a = Math.random();",
    'export const a = () => import("../adapters/sqlite");',
  ])("rejects %s", async (code) => {
    expect(await ruleIds(code)).toContain("no-restricted-syntax");
  });

  it("allows engine code that takes time and randomness as arguments", async () => {
    const code = 'import type { Clock } from "../ports/clock";\nexport const a = (c: Clock) => new Date(c.now());';
    expect(await ruleIds(code)).toEqual([]);
  });

  it("keeps the HTML rule in the engine and leaves other folders free to read the clock", async () => {
    expect(await ruleIds("export const a = (e: Element) => e.innerHTML;")).toContain("no-restricted-syntax");
    expect(await ruleIds("export const a = Date.now();", "src/adapters/probe.ts")).toEqual([]);
  });
});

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
    'import "@/lib/db";',
    'import "../lib/db";',
    'import "../../lib/db.ts";',
    'import "openai";',
  ])("rejects %s", async (code) => {
    expect(await ruleIds(code)).toContain("no-restricted-imports");
  });

  it.each([
    "export const a = Date.now();",
    "export const a = new Date();",
    "export const a = Math.random();",
    'export const a = () => import("../adapters/sqlite");',
    'export const a = () => import("@/lib/db");',
    'export const a = () => import("openai");',
    "export const a = Date();",
    "export const a = performance.now();",
    "export const a = crypto.randomUUID();",
    "export const a = crypto.getRandomValues(new Uint8Array(1));",
    'export const a = window.fetch("x");',
  ])("rejects %s", async (code) => {
    expect(await ruleIds(code)).toContain("no-restricted-syntax");
  });

  it.each(["export const a = process.env;", 'export const a = Buffer.from("x");'])(
    "rejects %s outside tests, in the engine and elsewhere",
    async (code) => {
      for (const file of ["src/engine/probe.ts", "src/adapters/probe.ts", "src/screens/probe.tsx"]) {
        expect(await ruleIds(code, file), file).toContain("no-restricted-globals");
      }
      expect(await ruleIds(code, "src/adapters/probe.test.ts")).toEqual([]);
    },
  );

  it("lets only the composition root and the adapters import adapters", async () => {
    const code = 'export * from "@/adapters/clock";';
    for (const file of ["src/screens/probe.tsx", "src/App.tsx", "src/app/ServicesContext.tsx", "src/lib/probe.ts"]) {
      expect(await ruleIds(code, file), file).toContain("no-restricted-imports");
    }
    for (const file of ["src/app/services.ts", "src/adapters/probe.ts", "src/app/slice.test.tsx"]) {
      expect(await ruleIds(code, file), file).toEqual([]);
    }
  });

  it('rejects fetch("x")', async () => {
    expect(await ruleIds('export const a = fetch("x");')).toContain("no-restricted-globals");
  });

  it("allows the other helpers in src/lib", async () => {
    expect(await ruleIds('export * from "../lib/sanitize";')).toEqual([]);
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

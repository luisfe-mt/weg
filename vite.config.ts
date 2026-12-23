import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import addFormats from "ajv-formats";
import type { Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

const host = process.env.TAURI_DEV_HOST;

const schemaDir = path.resolve(import.meta.dirname, "schemas");
const schemaFiles = readdirSync(schemaDir)
  .filter((name) => name.endsWith(".schema.json"))
  .map((name) => path.join(schemaDir, name));

// ajv normally builds a validator with `new Function` while the app runs, which
// our CSP blocks. So the validator is written out as ordinary code here instead.
function sublevelValidatorSource(): string {
  const ajv = new Ajv2020({
    // Same strictness as scripts/validate-content.mjs.
    strict: true,
    strictRequired: false,
    strictTypes: false,
    code: { source: true, esm: true },
  });
  addFormats(ajv);
  for (const file of schemaFiles) ajv.addSchema(JSON.parse(readFileSync(file, "utf8")));
  const validate = ajv.getSchema("https://github.com/luisfe-mt/weg/schemas/sublevel.schema.json");
  if (!validate) throw new Error("schemas/sublevel.schema.json not found");

  // ajv still emits `require(...)` for its helpers, which a browser does not have.
  const imports: string[] = [];
  const code = standaloneCode(ajv, validate).replace(/require\("([^"]+)"\)/g, (_match, id: string) => {
    const name = `dependency${imports.length}`;
    imports.push(`import ${name} from "${id}";`);
    return `asRequired(${name})`;
  });
  // A default import gives either the whole module or only its default function.
  const asRequired = `function asRequired(m) { return typeof m === "function" ? { default: m } : m; }`;
  const source = [...imports, asRequired, code].join("\n");
  // Fail the build rather than ship an app that cannot read its curriculum.
  if (/\bnew Function\b|\beval\(|\brequire\(/.test(source)) {
    throw new Error("The sublevel validator needs eval or require, which the app cannot run");
  }
  return source;
}

// Serves the generated code for `schemas/sublevel.schema.json?validator`.
function sublevelValidator(): Plugin {
  const virtualId = "\0sublevel-validator";
  return {
    name: "weg-sublevel-validator",
    enforce: "pre",
    resolveId(id) {
      if (id.endsWith("sublevel.schema.json?validator")) return virtualId;
    },
    load(id) {
      if (id !== virtualId) return;
      for (const file of schemaFiles) this.addWatchFile(file);
      return sublevelValidatorSource();
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [sublevelValidator(), react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },

  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.ts", "evals/**/*.test.ts"],
    // .claude holds agent worktrees: whole copies of the repo. The pattern is relative to the
    // root, so tests still run when the checkout is itself one of those worktrees.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});

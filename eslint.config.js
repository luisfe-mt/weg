import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const noHtmlInjection =
  "Never inject HTML. Render text through React and sanitizeAiText (src/lib/sanitize.ts).";
// Security rule from CLAUDE.md: AI output is plain text and is never injected as HTML.
const htmlSyntax = [
  { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: noHtmlInjection },
  { selector: "MemberExpression[property.name=/^(innerHTML|outerHTML)$/]", message: noHtmlInjection },
];

// CLAUDE.md coding rule 2: the engine is pure.
const pureImports = "The engine is pure: no React, Tauri, adapters, database or AI client. Depend on a port in src/ports/.";
const pureIo = "The engine does no I/O. Depend on a port in src/ports/.";
const pureTime = "The engine is pure: take time from a Clock and randomness from a seed (src/engine/random.ts).";
// src/lib/db is listed because it loads the Tauri SQL plugin.
const impureModules = "^react(-dom)?(/|$)|^@tauri-apps/|^openai(/|$)|(^|/)adapters(/|$)|(^|/)lib/db(\\.[jt]s)?$";

const nodeOnly = "Node is not there when the app runs.";
const nodeGlobals = ["process", "Buffer"].map((name) => ({ name, message: nodeOnly }));

export default tseslint.config(
  // .claude holds agent worktrees: whole copies of the repo, checked from their own root.
  { ignores: ["dist", "src-tauri", "node_modules", "coverage", ".claude"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2022, globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "no-restricted-syntax": ["error", ...htmlSyntax],
      "no-eval": "error",
      "no-implied-eval": "error",
    },
  },
  // The app runs in the WebView. Some tests use Node, whose types would let these pass the type check.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/test/**"],
    rules: { "no-restricted-globals": ["error", ...nodeGlobals] },
  },
  // Only the composition root knows the adapters (ARCHITECTURE section 2).
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/adapters/**", "src/app/services.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "(^|/)adapters(/|$)", message: "Take it from the services (src/app/services.ts)." }] },
      ],
    },
  },
  {
    files: ["src/engine/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ regex: impureModules, message: pureImports }] }],
      "no-restricted-globals": ["error", { name: "fetch", message: pureIo }, ...nodeGlobals],
      // A later rule entry replaces the earlier one, so the HTML selectors are repeated here.
      "no-restricted-syntax": [
        "error",
        ...htmlSyntax,
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: pureTime },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: pureTime },
        { selector: "CallExpression[callee.name='Date']", message: pureTime },
        { selector: "MemberExpression[object.name='performance'][property.name='now']", message: pureTime },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: pureTime },
        { selector: "MemberExpression[property.name=/^(randomUUID|getRandomValues)$/]", message: pureTime },
        { selector: "MemberExpression[object.name=/^(window|globalThis|self)$/][property.name='fetch']", message: pureIo },
        // no-restricted-imports does not look at import().
        { selector: `ImportExpression[source.value=/${impureModules.replaceAll("/", "\\/")}/]`, message: pureImports },
      ],
    },
  },
  // shadcn/ui files are generated; they export variants next to components.
  { files: ["src/components/ui/**"], rules: { "react-refresh/only-export-components": "off" } },
  { files: ["scripts/**/*.mjs"], extends: [js.configs.recommended], languageOptions: { globals: globals.node } },
);

// Writes src/adapters/ai/allowed-models.json: for each role, the models that may serve it in the
// app. A model is admitted by a full eval run that passes the bar with the prompt version now in
// prompts/ (ADR 0003). Sample runs never admit one. Models keep the order of evals/models.json
// (cheapest first), and their params travel along because the score was measured with them.
//
//   node scripts/allowed-models.mjs                  rewrite the file
//   node scripts/allowed-models.mjs [root] --print   print it instead
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const ROLES = ["partner", "coach", "generator", "examiner"];
const args = process.argv.slice(2);
const root = path.resolve(args.find((a) => !a.startsWith("--")) ?? path.join(import.meta.dirname, ".."));
const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");

const { models } = JSON.parse(read("evals", "models.json"));
// Sample runs live in results/samples/, which this does not enter.
const runs = readdirSync(path.join(root, "evals", "results"))
  .filter((name) => name.endsWith(".json"))
  .map((name) => JSON.parse(read("evals", "results", name)));

function promptVersion(role) {
  const version = /^---\r?\n[\s\S]*?^version:\s*(\S+)/m.exec(read("prompts", `${role}.md`))?.[1];
  if (!version) throw new Error(`prompts/${role}.md has no version`);
  return version;
}

const allowed = Object.fromEntries(
  ROLES.map((role) => {
    const version = promptVersion(role);
    const passed = (id) =>
      runs.some((r) => r.role === role && r.model === id && r.promptVersion === version && r.sample === null && !r.learnerAtEnd && r.pass === true);
    const admitted = models.filter((m) => passed(m.id)).map((m) => ({ model: m.id, params: m.params ?? {} }));
    return [role, { promptVersion: version, models: admitted }];
  }),
);

const json = JSON.stringify(allowed, null, 2) + "\n";
if (args.includes("--print")) process.stdout.write(json);
else writeFileSync(path.join(root, "src", "adapters", "ai", "allowed-models.json"), json);

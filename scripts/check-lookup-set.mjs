// Fails when a word of the lookup's sentence set lacks its source links. Part of `npm run validate`.
//   node scripts/check-lookup-set.mjs [folder with sentences.json and sources.json]
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { lookupSetProblems } from "./lib/lookup-set.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2] ?? path.join(root, "data", "lookup-set");
const read = (name) => JSON.parse(readFileSync(path.join(dir, name), "utf8"));
const sources = read("sources.json");
const problems = lookupSetProblems(read("sentences.json"), sources);

console.log(`Lookup set: ${Object.keys(sources.entries).length} words.`);
if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}

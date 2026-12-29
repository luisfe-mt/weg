// Which vocabulary items in curriculum/ have a pronunciation in data/lemma/de-ipa.tsv.
//   npm run report:ipa              counts per sublevel
//   npm run report:ipa -- --list    also every missing item and every open ambiguous one
// A report, not a check: it always succeeds.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { loadIpaTable, pronunciation } from "./lib/ipa.mjs";

const curriculum = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "curriculum");
const table = loadIpaTable();
const list = process.argv.includes("--list");

const columns = ["sublevel", "items", "exists", "variants", "open", "missing"];
const rows = [];
const details = [];
const total = { sublevel: "all", items: 0, exists: 0, variants: 0, open: 0, missing: 0 };
for (const name of readdirSync(curriculum).filter((n) => n.endsWith(".json")).sort()) {
  const sublevel = name.replace(".json", "");
  const row = { sublevel, items: 0, exists: 0, variants: 0, open: 0, missing: 0 };
  for (const item of JSON.parse(readFileSync(path.join(curriculum, name), "utf8")).vocabulary ?? []) {
    const found = pronunciation(item, table);
    const column = found.kind ?? found.status;
    row.items++;
    row[column]++;
    if (column === "open" || column === "missing") {
      details.push([sublevel, column, item.lemma, item.pos, found.ipa.join("  ")].join("\t").trimEnd());
    }
  }
  for (const key of columns.slice(1)) total[key] += row[key];
  rows.push(row);
}
for (const line of [columns, ...[...rows, total].map((row) => columns.map((c) => row[c]))]) console.log(line.join("\t"));
if (list) console.log(["", ...details].join("\n"));

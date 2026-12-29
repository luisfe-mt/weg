// Writes data/lemma/de-ipa-shown.tsv, the table the app reads, from de-ipa.tsv. Needs no
// download: run `node scripts/choose-ipa.mjs` after changing a rule in lib/ipa.mjs.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatShown, loadIpaTable } from "./lib/ipa.mjs";

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "lemma", "de-ipa-shown.tsv");
const tsv = formatShown(loadIpaTable());
writeFileSync(out, tsv);
console.log(`Wrote ${tsv.split("\n").length - 2} lines, ${Buffer.byteLength(tsv)} bytes.`);

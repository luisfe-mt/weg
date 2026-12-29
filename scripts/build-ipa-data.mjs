// Builds data/lemma/de-ipa.tsv from the pinned Wiktionary download (ADR 0007):
// `npm run build:ipa`. Run it after `build:lemma`, and after curriculum/ gained
// words outside the frequency list. Kept: the ranked lemmas and every taught one.
import { createReadStream, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import { formatIpa, sliceEntry } from "./lib/ipa.mjs";
import { checkInput, KAIKKI } from "./lib/kaikki.mjs";
import { parseFrequency } from "./lib/lemma.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lemmaDir = path.join(root, "data", "lemma");
const curriculum = path.join(root, "curriculum");

const wanted = new Set(parseFrequency(readFileSync(path.join(lemmaDir, "de-frequency.tsv"), "utf8")).keys());
for (const name of readdirSync(curriculum).filter((n) => n.endsWith(".json"))) {
  const spec = JSON.parse(readFileSync(path.join(curriculum, name), "utf8"));
  for (const item of spec.vocabulary ?? []) wanted.add(item.lemma);
}

await checkInput(KAIKKI, KAIKKI.file);
const entries = new Map();
const lines = createInterface({ input: createReadStream(KAIKKI.file).pipe(createGunzip()), crlfDelay: Infinity });
for await (const line of lines) {
  if (!line) continue;
  const e = JSON.parse(line);
  if (!wanted.has(e.word)) continue;
  const slice = sliceEntry(e);
  if (!slice) continue;
  if (!entries.has(e.word)) entries.set(e.word, []);
  entries.get(e.word).push(slice);
}

const tsv = formatIpa(entries);
writeFileSync(path.join(lemmaDir, "de-ipa.tsv"), tsv);
console.log(`Wrote ${entries.size} of ${wanted.size} lemmas, ${tsv.split("\n").length - 2} lines, ${Buffer.byteLength(tsv)} bytes.`);

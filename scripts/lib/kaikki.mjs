// The pinned Wiktionary download that the data/lemma/ tables are sliced from (ADR 0007).
// A changed checksum means the source was republished: rebuild every table from it,
// review the diffs, then update the checksum here.
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const KAIKKI = {
  url: "https://kaikki.org/dictionary/German/kaikki.org-dictionary-German.jsonl.gz",
  file: path.join(root, ".cache", "kaikki", "kaikki.org-dictionary-German.jsonl.gz"),
  sha256: "e16ea346863a1d0bc9e0533f83015b3847ec8b0a065ad2620b76a19bb005b520",
};

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (d) => hash.update(d)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
  });
}

/** Stops the script unless `file` is there and is the pinned download of `src`. */
export async function checkInput(src, file) {
  if (!existsSync(file)) {
    console.error(`Missing ${path.relative(root, file)}.\nDownload ${src.url} to that path and run again.`);
    process.exit(1);
  }
  const got = await sha256(file);
  if (got !== src.sha256) {
    console.error(`${path.relative(root, file)}: checksum ${got} is not the pinned ${src.sha256}.`);
    process.exit(1);
  }
}

// Writes THIRD_PARTY_NOTICES.md: what the installer ships that others wrote, with the licence
// texts. `--check` writes nothing and fails when the file is out of date. Both fail when a
// shipped package is off the allow-list in CLAUDE.md. Needs `npm ci` and cargo.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

// The code row of the allow-list in CLAUDE.md. LGPL is left out on purpose: it is allowed only
// dynamically linked, which this script cannot see, so it stops here for a person to decide.
const ALLOWED = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "Zlib",
  "Unicode-3.0",
  "MPL-2.0",
  "CC0-1.0",
]);

// package.json lists these under "dependencies", but they only build the app.
const BUILD_ONLY = new Set(["@tailwindcss/vite"]);
// Their CSS is copied into the app (src/index.css). Their own dependencies are not.
const CSS_ONLY = ["tw-animate-css", "shadcn"];

const LICENCE_FILE = /^(licen[cs]e|copying|notice|copyright|unlicense)/i;
const TARGET = "x86_64-pc-windows-msvc";

/** Whether an SPDX expression can be met with licences on the list. An exception (WITH) never is. */
export function isAllowed(expression) {
  // "/" is the old way Cargo wrote OR.
  const tokens = String(expression ?? "").replaceAll("/", " OR ").match(/\(|\)|[^\s()]+/g) ?? [];
  let at = 0;
  function atom() {
    const token = tokens[at++];
    if (token === "(") {
      const inner = either();
      at++;
      return inner;
    }
    if (tokens[at] === "WITH") {
      at += 2;
      return false;
    }
    return ALLOWED.has(token);
  }
  function all() {
    let ok = atom();
    while (tokens[at] === "AND") {
      at++;
      ok = atom() && ok;
    }
    return ok;
  }
  function either() {
    let ok = all();
    while (tokens[at] === "OR") {
      at++;
      ok = all() || ok;
    }
    return ok;
  }
  return tokens.length > 0 && either() && at === tokens.length;
}

/** The lock file entries that end up in the app: the dependencies and what they need. */
export function shippedNpm(lock, buildOnly = BUILD_ONLY, cssOnly = CSS_ONLY) {
  const entries = lock.packages;
  /** Where Node finds `name` when `from` asks for it. */
  function find(from, name) {
    for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf("/node_modules/")))) {
      const key = `${base ? `${base}/` : ""}node_modules/${name}`;
      if (entries[key]) return key;
      if (!base) return undefined;
    }
  }
  const found = new Set();
  function visit(from, name, optional) {
    const key = find(from, name);
    if (!key) {
      if (optional) return;
      throw new Error(`${name}, needed by ${from || "package.json"}, is not in package-lock.json`);
    }
    if (found.has(key)) return;
    found.add(key);
    const entry = entries[key];
    for (const dependency of Object.keys(entry.dependencies ?? {})) visit(key, dependency, false);
    for (const dependency of Object.keys(entry.optionalDependencies ?? {})) visit(key, dependency, true);
    for (const dependency of Object.keys(entry.peerDependencies ?? {})) {
      // An optional peer is there only if something else asked for it.
      if (!entry.peerDependenciesMeta?.[dependency]?.optional) visit(key, dependency, false);
    }
  }
  for (const name of Object.keys(entries[""].dependencies)) if (!buildOnly.has(name)) visit("", name, false);
  for (const name of cssOnly) {
    const key = find("", name);
    if (!key) throw new Error(`${name} is not in package-lock.json`);
    found.add(key);
  }
  // Type declarations are erased by the compiler, so they are not shipped.
  return [...found].filter((key) => !key.includes("node_modules/@types/")).sort();
}

const clean = (text) =>
  text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();

function licenceTexts(folder) {
  return readdirSync(folder)
    .filter((name) => LICENCE_FILE.test(name) && statSync(path.join(folder, name)).isFile())
    .sort()
    .map((name) => clean(readFileSync(path.join(folder, name), "utf8")))
    .filter(Boolean);
}

function npmPackages(root) {
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  return shippedNpm(lock).map((key) => {
    const folder = path.join(root, key);
    if (!existsSync(folder)) throw new Error(`${key} is not installed. Run npm ci.`);
    const manifest = JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));
    const repository = manifest.repository?.url ?? manifest.repository;
    return {
      name: manifest.name,
      version: manifest.version,
      licence: typeof manifest.license === "string" ? manifest.license : "",
      url: String(repository ?? manifest.homepage ?? `https://www.npmjs.com/package/${manifest.name}`),
      authors: [manifest.author?.name ?? manifest.author].filter(Boolean).join(", "),
      texts: licenceTexts(folder),
    };
  });
}

/** The crates linked into the Windows program: normal dependencies, not build or test ones. */
function cargoPackages(root) {
  const args = ["metadata", "--format-version", "1", "--locked", "--filter-platform", TARGET];
  args.push("--manifest-path", path.join(root, "src-tauri", "Cargo.toml"));
  const metadata = JSON.parse(execFileSync("cargo", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const found = new Set();
  function visit(id) {
    for (const dependency of nodes.get(id).deps) {
      if (found.has(dependency.pkg) || !dependency.dep_kinds.some((use) => use.kind === null)) continue;
      found.add(dependency.pkg);
      visit(dependency.pkg);
    }
  }
  visit(metadata.resolve.root);
  return metadata.packages
    .filter((crate) => found.has(crate.id))
    .map((crate) => ({
      name: crate.name,
      version: crate.version,
      licence: crate.license ?? "",
      url: crate.repository ?? `https://crates.io/crates/${crate.name}`,
      authors: crate.authors.join(", "),
      texts: licenceTexts(path.dirname(crate.manifest_path)),
    }));
}

/** Microsoft's loader, linked into the program by webview2-com-sys. The crate has no text for it. */
function webview2Loader(root) {
  return {
    name: "Microsoft WebView2 loader",
    version: "(in webview2-com-sys)",
    licence: "BSD-3-Clause",
    url: "https://www.nuget.org/packages/Microsoft.Web.WebView2",
    authors: "Microsoft Corporation",
    // Copied from LICENSE.txt of that package, version 1.0.3800.47, whose x64
    // WebView2LoaderStatic.lib is byte for byte the one in webview2-com-sys 0.39.1.
    texts: [clean(readFileSync(path.join(root, "scripts", "lib", "webview2-LICENSE.txt"), "utf8"))],
  };
}

/** A DLL the Tauri bundler downloads into the installer. No lock file names it. */
function nsisUtils(root) {
  return {
    name: "nsis_tauri_utils.dll",
    // The version in the bundler's log in CI. A new @tauri-apps/cli can bring another one.
    version: "0.5.3",
    licence: "MIT OR Apache-2.0",
    url: "https://github.com/tauri-apps/nsis-tauri-utils",
    authors: "Tauri Programme within The Commons Conservancy",
    texts: [clean(readFileSync(path.join(root, "scripts", "lib", "nsis-tauri-utils-LICENSE.txt"), "utf8"))],
  };
}

// The files under data/ that dataSection() credits. Add a file only together with its credit.
const CREDITED_DATA = new Set(["data/lemma/de-frequency.tsv", "data/lemma/de-forms.tsv", "data/lemma/de-ipa.tsv", "data/lemma/de-ipa-shown.tsv", "data/word-pairs/pairs.json"]);

/** Fails when the app takes in a data file that nobody is credited for. */
function checkDataImports(root) {
  const missing = new Set();
  for (const folder of ["src", path.join("src-tauri", "src")]) {
    if (!existsSync(path.join(root, folder))) continue;
    for (const name of readdirSync(path.join(root, folder), { recursive: true })) {
      if (!/\.(tsx?|rs)$/.test(name) || /\.test\.tsx?$/.test(name)) continue;
      const code = readFileSync(path.join(root, folder, name), "utf8");
      // A quoted relative path into data/, as in import, import(), import.meta.glob and include_str!.
      for (const [, file] of code.matchAll(/["'`](?:@\/|\.{1,2}\/|\/)(?:\.\.\/)*(data\/[^"'`?]+)/g)) {
        if (!CREDITED_DATA.has(file)) missing.add(file);
      }
    }
  }
  if (missing.size > 0) {
    throw new Error(`The app imports data with no attribution entry in scripts/notices.mjs:\n  ${[...missing].join("\n  ")}`);
  }
}

/** What the shipped data owes, read from the files that carry it. */
export function dataSection(root) {
  checkDataImports(root);
  const read = (...parts) => readFileSync(path.join(root, ...parts), "utf8");
  // The credits written beside the tables, so there is one place to change them.
  const lemma = clean(read("data", "lemma", "README.md").split("## Attribution")[1] ?? "");
  if (!lemma) throw new Error("data/lemma/README.md has no Attribution section");
  const pairs = JSON.parse(read("data", "word-pairs", "pairs.json"));
  const credited = new Map();
  for (const file of readdirSync(path.join(root, "curriculum")).filter((name) => name.endsWith(".json")).sort()) {
    for (const source of JSON.parse(read("curriculum", file)).sources ?? []) {
      // "Weg lemma frequency list" is the table credited above.
      if (source.licence !== "original" && source.url) {
        credited.set(source.name, `- ${source.name}, ${source.licence}, ${source.url}`);
      }
    }
  }
  return [
    "### Word tables (data/lemma/)",
    lemma,
    "### Word pairs (data/word-pairs/pairs.json, CC BY-SA 4.0)",
    Object.values(pairs.sources)
      .map((source) => `- ${source.attribution} https://creativecommons.org/licenses/by-sa/4.0/`)
      .join("\n"),
    "### Course",
    [...credited.values()].sort().join("\n"),
  ].join("\n\n");
}

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** Licence id, its fixed text if written here, else how to find it among the shipped texts. */
const STANDARD = [
  ["MIT", MIT],
  ["Apache-2.0", undefined, /^Apache License\s+Version 2\.0/],
  ["MPL-2.0", undefined, /^Mozilla Public License Version 2\.0/],
];

const isSibling = (other, item) => other.texts.length > 0 && other.url === item.url && other.licence === item.licence;

/** The whole file. Throws, naming every package, if one cannot be listed honestly. */
export function render(packages, data) {
  const refused = packages.filter((item) => !isAllowed(item.licence));
  if (refused.length > 0) {
    const lines = refused.map((item) => `  ${item.name} ${item.version}: ${item.licence || "no licence stated"}`);
    throw new Error(`Off the allow-list in CLAUDE.md (LuisFe decides):\n${lines.join("\n")}`);
  }
  const named = (item) => `${item.name} ${item.version}`;
  const sorted = [...packages].sort((a, b) => (named(a) < named(b) ? -1 : 1));
  const texts = new Map();
  const without = [];
  for (const item of sorted) {
    // A crate without a file often has a sibling from the same repository that has one.
    const own = item.texts.length > 0 ? item : sorted.find((other) => isSibling(other, item));
    if (!own) without.push(item);
    for (const text of own?.texts ?? []) texts.set(text, [...(texts.get(text) ?? []), named(item)]);
  }
  // The standard terms, for what is left. BSD and the like name their owner, so they have none.
  const standard = new Map();
  const unlisted = without.map((item) => {
    const found = STANDARD.find(([id]) => item.licence.includes(id));
    const text = found && (found[1] ?? [...texts.keys()].find((other) => found[2].test(other)));
    if (!text) throw new Error(`${named(item)} has no licence file and no standard text here: ${item.licence}`);
    standard.set(`${found[0]} terms`, text);
    return `- ${named(item)}, ${item.authors || "authors: see the source"}: ${found[0]} terms below`;
  });
  const block = (text) => `~~~~text\n${text}\n~~~~`;
  return [
    "# Third-party notices",
    "Generated by `node scripts/notices.mjs`. Do not edit by hand.",
    "Weg's own code is under the MIT licence. It ships the work of others, listed here.",
    "## Data",
    data,
    "## Packages",
    "Source code for each, including those under MPL-2.0, is at the address given. None is modified. The program also contains the Rust standard library (MIT OR Apache-2.0) and SQLite (public domain). The installer is made with NSIS (zlib licence).",
    sorted.map((item) => `- ${named(item)} (${item.licence}) ${item.url}`).join("\n"),
    "## Licence texts",
    ...[...texts].map(([text, names]) => `### ${names.join(", ")}\n\n${block(text)}`),
    ...(unlisted.length > 0 ? ["## Packages that ship no licence file", unlisted.join("\n")] : []),
    ...[...standard].map(([name, text]) => `### ${name}\n\n${block(text)}`),
    "",
  ].join("\n\n");
}

function main() {
  const root = path.resolve(import.meta.dirname, "..");
  const file = path.join(root, "THIRD_PARTY_NOTICES.md");
  const wanted = render([...npmPackages(root), ...cargoPackages(root), webview2Loader(root), nsisUtils(root)], dataSection(root));
  if (!process.argv.includes("--check")) {
    writeFileSync(file, wanted);
    console.log(`Wrote ${file}`);
  } else if (!existsSync(file) || readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== wanted) {
    throw new Error("THIRD_PARTY_NOTICES.md is out of date. Run `npm run notices` and commit it.");
  } else {
    console.log("THIRD_PARTY_NOTICES.md is up to date and every shipped package is on the allow-list.");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

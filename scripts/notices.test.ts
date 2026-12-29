// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dataSection, isAllowed, render, shippedNpm } from "./notices.mjs";

const pkg = (name: string, licence: string, texts: string[] = [`Copyright of ${name}`], url = `https://example.org/${name}`) => ({
  name,
  version: "1.0.0",
  licence,
  url,
  authors: "",
  texts,
});

describe("the licence allow-list", () => {
  it("accepts a listed licence, and a choice that holds one", () => {
    for (const ok of ["MIT", "Apache-2.0", "MPL-2.0", "Unlicense OR MIT", "BSD-3-Clause/MIT", "(MIT OR Apache-2.0) AND Unicode-3.0"]) {
      expect(isAllowed(ok), ok).toBe(true);
    }
  });

  it("refuses the rest", () => {
    const refused = ["GPL-3.0", "AGPL-3.0", "LGPL-2.1", "CC-BY-NC-4.0", "MIT AND GPL-3.0", "Apache-2.0 WITH LLVM-exception", ""];
    for (const no of refused) expect(isAllowed(no), no).toBe(false);
    expect(isAllowed(undefined)).toBe(false);
  });

  it("stops the file, naming every refused package", () => {
    expect(() => render([pkg("fine", "MIT"), pkg("one", "GPL-3.0"), pkg("two", "")], "data")).toThrow(
      /one 1\.0\.0: GPL-3\.0\n {2}two 1\.0\.0: no licence stated/,
    );
  });
});

describe("licence texts", () => {
  it("takes a missing text from a sibling of the same repository", () => {
    const file = render([pkg("a", "BSD-3-Clause", ["Copyright of the owner"], "repo"), pkg("b", "BSD-3-Clause", [], "repo")], "data");
    expect(file).toContain("### a 1.0.0, b 1.0.0\n\n~~~~text\nCopyright of the owner");
    expect(file).not.toContain("ship no licence file");
  });

  it("gives the standard terms otherwise, and fails where there are none", () => {
    expect(render([pkg("bare", "MIT", [])], "data")).toMatch(/bare 1\.0\.0, authors: see the source: MIT terms below[\s\S]*Permission is hereby granted/);
    expect(() => render([pkg("bare", "BSD-3-Clause", [])], "data")).toThrow(/bare 1\.0\.0 has no licence file/);
  });
});

describe("what npm ships", () => {
  const lock = {
    packages: {
      "": { dependencies: { app: "1", builder: "1" } },
      "node_modules/app": { dependencies: { inner: "1", "@types/app": "1" }, peerDependencies: { extra: "1" }, peerDependenciesMeta: { extra: { optional: true } } },
      "node_modules/app/node_modules/inner": {},
      "node_modules/inner": {},
      "node_modules/@types/app": {},
      "node_modules/builder": {},
      "node_modules/extra": {},
      "node_modules/styles": { dependencies: { builder: "1" } },
    },
  };

  it("follows dependencies the way Node resolves them, without build tools and types", () => {
    expect(shippedNpm(lock, new Set(["builder"]), ["styles"])).toEqual([
      "node_modules/app",
      "node_modules/app/node_modules/inner",
      "node_modules/styles",
    ]);
  });
});

describe("the data attributions", () => {
  const root = path.resolve(import.meta.dirname, "..");

  it("names every source whose data ships", () => {
    const section = dataSection(root);
    for (const source of ["Wiktionary", "Leipzig Corpora Collection", "CC BY 4.0", "openthesaurus.de", "Deutsch im Blick"]) {
      expect(section).toContain(source);
    }
  });

  it("fails on a data file the app imports and nobody is credited for", () => {
    const app = mkdtempSync(path.join(tmpdir(), "weg-notices-"));
    try {
      mkdirSync(path.join(app, "src"));
      writeFileSync(path.join(app, "src", "names.ts"), 'export const names = () => import("../../data/names/de-names.tsv?raw");');
      expect(() => dataSection(app)).toThrow(/no attribution entry.*\n {2}data\/names\/de-names\.tsv$/);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  });

  it("is in the committed file", () => {
    const file = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8").replace(/\r\n/g, "\n");
    expect(file, "THIRD_PARTY_NOTICES.md is out of date: run `npm run notices`").toContain(dataSection(root));
  });
});

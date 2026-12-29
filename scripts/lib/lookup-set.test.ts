// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lookupSetProblems, STATUS } from "./lookup-set.mjs";

const commit = "a".repeat(40);
const file = { url: `https://github.com/o/r/blob/${commit}/f`, sha256: "b".repeat(64) };
const sources = {
  status: STATUS,
  sources: { morphy: { files: ["m"] }, treebank: { files: ["t"] } },
  files: { m: file, t: file },
};
const confirmed = { class: "confirmed", morphy: ["m"], treebank: ["t"] };
const word = { word: "Gut", lemmas: ["gut"] };
const set = (words: object[] = [word], text = "Gut.") => ({
  status: STATUS,
  sentences: [{ id: "s01", text, words }],
});
const problems = (entry: object | undefined, words?: object[], text?: string) =>
  lookupSetProblems(set(words, text), { ...sources, entries: entry ? { "s01:0": entry } : {} });

describe("the lookup set's rules", () => {
  it("accept a word both sources were checked for, and the other classes with a reason", () => {
    expect(problems(confirmed)).toEqual([]);
    expect(problems({ class: "one source", treebank: ["t"], why: "x" })).toEqual([]);
    expect(problems({ class: "rule only", why: "x" })).toEqual([]);
    expect(problems({ class: "sources differ", morphy: ["m"], why: "x" })).toEqual([]);
  });

  it.each([
    ["no entry", undefined, "no entry"],
    ["a confirmed word with one link", { class: "confirmed", morphy: ["m"] }, "both sources"],
    ["an empty link list", { class: "confirmed", morphy: [], treebank: ["t"] }, "no source link for morphy"],
    ["the other source's file", { class: "confirmed", morphy: ["t"], treebank: ["t"] }, "no source link for morphy"],
    ["one source with two links", { ...confirmed, class: "one source", why: "x" }, "exactly one"],
    ["rule only with a link", { class: "rule only", morphy: ["m"], why: "x" }, "rule only has no"],
    ["sources that differ without a link", { class: "sources differ", why: "x" }, "needs a source link"],
    ["no reason", { class: "one source", morphy: ["m"] }, "no reason"],
    ["a class of its own", { class: "sure", why: "x" }, "unknown class"],
  ])("reject %s", (_name, entry, message) => {
    expect(problems(entry).join()).toContain(message);
  });

  it.each([
    ["a word the text does not have", [word], "Gut so.", "words are not those"],
    ["two sentences in one", [word], "Gut. Gut.", "words are not those"],
    ["two base words without a reason", [{ word: "Gut", lemmas: ["gut", "Gut"] }], "Gut.", "no reason"],
    ["no base word", [{ word: "Gut", lemmas: [] }], "Gut.", "no base word"],
  ])("reject %s", (_name, words, text, message) => {
    expect(problems(confirmed, words, text).join()).toContain(message);
  });

  it("reject an entry without a word, a link without a commit and a missing status", () => {
    const loose = { ...file, url: "https://github.com/o/r/blob/master/f", sha256: "" };
    const found = lookupSetProblems(
      { ...set(), status: "" },
      { ...sources, status: "", files: { m: loose, t: file }, entries: { "s01:0": confirmed, "s09:0": confirmed } },
    ).join();
    for (const message of ["sentences: status", "sources: status", "must name a commit", "no sha256", "no such word"]) {
      expect(found).toContain(message);
    }
  });

  it("reject an id used twice", () => {
    const one = set();
    const twice = { ...one, sentences: [...one.sentences, ...one.sentences] };
    expect(lookupSetProblems(twice, { ...sources, entries: { "s01:0": confirmed } }).join()).toContain("used twice");
  });

  it("run over the real files as part of npm run validate", () => {
    expect(JSON.parse(readFileSync("package.json", "utf8")).scripts.validate).toContain("check-lookup-set.mjs");
    execFileSync(process.execPath, ["scripts/check-lookup-set.mjs"], { stdio: "pipe" });
  });

  it("make the script fail on a set that breaks one", () => {
    const folder = mkdtempSync(path.join(tmpdir(), "weg-lookup-"));
    try {
      writeFileSync(path.join(folder, "sentences.json"), JSON.stringify(set()));
      writeFileSync(path.join(folder, "sources.json"), JSON.stringify({ ...sources, entries: {} }));
      expect(() => execFileSync(process.execPath, ["scripts/check-lookup-set.mjs", folder], { stdio: "pipe" })).toThrow(
        "no entry in sources.json",
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("the leak check and the lookup set", () => {
  const leaks = (text: string) => {
    const folder = mkdtempSync(path.join(tmpdir(), "weg-lookup-"));
    try {
      const sentences = path.join(folder, "sentences.json");
      writeFileSync(sentences, JSON.stringify({ sentences: [{ id: "s01", text }] }));
      execFileSync(process.execPath, ["scripts/check-leaks.mjs", sentences], { stdio: "pipe" });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  const long = (text: string) => text.split(/\s+/).length >= 8 && !/[.!?].+\s/.test(text);
  const taught = JSON.parse(readFileSync("curriculum/A2.1.json", "utf8")).vocabulary;

  it("fails on a sentence from gold/", () => {
    const gold = readFileSync("gold/corrections.jsonl", "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line).corrected as string)
      .find(long)!;
    expect(() => leaks(gold)).toThrow("gold");
  }, 30_000);

  it("fails on a gold sentence in curriculum/shared/", () => {
    const gold = readFileSync("gold/corrections.jsonl", "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line).corrected as string)
      .find(long)!;
    const folder = mkdtempSync(path.join(tmpdir(), "weg-shared-"));
    try {
      writeFileSync(path.join(folder, "card.json"), JSON.stringify({ title: gold }));
      const run = () =>
        execFileSync(process.execPath, ["scripts/check-leaks.mjs", "data/lookup-set/sentences.json", folder], { stdio: "pipe" });
      expect(run).toThrow("curriculum/shared/card.json");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 30_000);

  it("fails on a sentence from curriculum/", () => {
    const example = taught.map((v: { example: { de: string } }) => v.example.de).find(long);
    expect(() => leaks(example)).toThrow("curriculum");
  }, 30_000);
});

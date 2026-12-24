// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { createLemmaSource } from "./lemma-tables";

const FREQUENCY = [
  "rank\tlemma\tper_million\tpos\tgenders\tplurals",
  "1\tder\t116399\tarticle,pron\t\t",
  "2\tWohnung\t170.5\tnoun\tf\tWohnungen",
].join("\r\n");
const FORMS = ["form\tlemmas", "die\tder", "gehört\tgehören|hören", ""].join("\n");

const NAMES = ["name", "Anna", "Berlin", ""].join("\r\n");

const fixture = () => vi.fn(async () => ({ frequency: FREQUENCY, forms: FORMS, names: NAMES }));

describe("lemma tables", () => {
  it("parses both tables, leaving out the header and empty lines", async () => {
    const { lemmas, forms } = await createLemmaSource(fixture()).load();
    expect([...lemmas]).toEqual([
      ["der", { rank: 1, perMillion: 116399, pos: ["article", "pron"], genders: [], plurals: [] }],
      ["Wohnung", { rank: 2, perMillion: 170.5, pos: ["noun"], genders: ["f"], plurals: ["Wohnungen"] }],
    ]);
    expect([...forms]).toEqual([
      ["die", ["der"]],
      ["gehört", ["gehören", "hören"]],
    ]);
  });

  it("reads the name list, leaving out its header", async () => {
    expect([...(await createLemmaSource(fixture()).load()).names!]).toEqual(["Anna", "Berlin"]);
  });

  it("reads the files only when first asked, and only once", async () => {
    const read = fixture();
    const source = createLemmaSource(read);
    expect(read).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([source.load(), source.load()]);
    expect(await source.load()).toBe(first);
    expect(second).toBe(first);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed load", async () => {
    const read = fixture().mockRejectedValueOnce(new Error("no file"));
    const source = createLemmaSource(read);
    await expect(source.load()).rejects.toThrow("no file");
    expect((await source.load()).lemmas.size).toBe(2);
  });

  it.each([
    ["a missing column", { frequency: FREQUENCY, forms: "form\tlemmas\ndie", names: NAMES }, "de-forms.tsv"],
    ["a rank that is no number", { frequency: "header\nx\tder\t1\tpron\t\t", forms: FORMS, names: NAMES }, "de-frequency.tsv"],
  ])("rejects %s", async (_name, files, file) => {
    await expect(createLemmaSource(async () => files).load()).rejects.toThrow(file);
  });

  it("loads the bundled tables the same way as the content scripts do", async () => {
    const tables = await createLemmaSource().load();
    const scripts = loadLemmaData();
    expect(tables.lemmas).toEqual(scripts.lemmas);
    expect(tables.forms).toEqual(scripts.forms);
    expect(tables.names).toContain("Anna");
    expect(tables.names!.size).toBeGreaterThan(5000);
  });
});

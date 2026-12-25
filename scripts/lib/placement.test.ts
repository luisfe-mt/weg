import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain Node module shared with the content scripts; it has no type declarations.
import { LEVELS, placementProblems } from "./placement.mjs";
import { loadLemmaData } from "./lemma.mjs";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const specs = new Map((LEVELS as string[]).map((l) => [l, read(`curriculum/${l}.json`)]));
const data = loadLemmaData();
const items = read("curriculum/placement/placement.json").items as { sublevel: string }[];
const problems = (list: object[]) => placementProblems({ items: list }, { specs, data, levels: LEVELS }) as string[];

describe("placement items", () => {
  it("passes for the file in curriculum/", () => {
    expect(problems(items)).toEqual([]);
  });
  it("reports a sublevel that is left out altogether", () => {
    expect(problems(items.filter((i) => i.sublevel !== "B2.3"))).toContain("B2.3 has 0 items, at least 8 needed");
  });
});

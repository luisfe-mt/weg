import { describe, expect, it } from "vitest";
import nounWithoutArticle from "../../schemas/examples/invalid/noun-without-article.json";
import { ContentError, getSublevel, listSublevels, parseSublevel } from "./curriculum.ts";

const ids = ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "B2.3", "C1.1", "C1.2"];

function errorFrom(run: () => unknown): ContentError {
  try {
    run();
  } catch (error) {
    if (error instanceof ContentError) return error;
    throw error;
  }
  throw new Error("expected a ContentError");
}

describe("curriculum loader", () => {
  it("loads all 11 sublevels in order", () => {
    const all = listSublevels();
    expect(all.map((s) => s.id)).toEqual(ids);
    expect(all.map((s) => s.order)).toEqual(ids.map((_, i) => i + 1));
  });

  it("returns one sublevel by id", () => {
    expect(getSublevel("A2.2").grammar[0]?.id).toBe("g-subordinate-weil");
  });

  it("rejects the invalid fixture and names the file", () => {
    const file = "schemas/examples/invalid/noun-without-article.json";
    const error = errorFrom(() => parseSublevel(file, nounWithoutArticle.data));
    expect(error.file).toBe(file);
    expect(error.message).toContain(file);
  });

  it("names the first failing path inside a sublevel", () => {
    const spec = getSublevel("A2.2");
    const broken = { ...spec, vocabulary: [nounWithoutArticle.data] };
    const error = errorFrom(() => parseSublevel("curriculum/A2.2.json", broken));
    expect(error.path).toBe("/vocabulary/0/article");
  });

  it("checks string formats", () => {
    const broken = { ...getSublevel("A2.2"), sources: [{ name: "x", licence: "original", url: "https://a b" }] };
    expect(errorFrom(() => parseSublevel("x.json", broken)).path).toBe("/sources/0/url");
  });
});

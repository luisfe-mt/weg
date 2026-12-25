import { describe, expect, it } from "vitest";
import { speechParts } from "./speechParts";

describe("speechParts", () => {
  it("leaves a text the voice takes as it is", () => {
    expect(speechParts("Ich gehe.\nDu gehst.")).toEqual(["Ich gehe.\nDu gehst."]);
  });

  it("cuts a longer one between sentences, and a very long sentence between words", () => {
    const parts = speechParts(`${"Ich gehe heute. ".repeat(200)}${"Wort ".repeat(500)}`);
    expect(parts.every((part) => part.length <= 2000)).toBe(true);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts[0]!.endsWith("heute.")).toBe(true);
    expect(parts.join(" ").split(/\s+/)).toHaveLength(600 + 500);
  });
});

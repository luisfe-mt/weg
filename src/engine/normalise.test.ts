import { describe, expect, it } from "vitest";
import { normaliseAnswer } from "./normalise";

describe("normaliseAnswer", () => {
  it("composes characters (NFC)", () => {
    expect(normaliseAnswer("u\u0308ber")).toBe("\u00fcber");
  });

  it("trims and collapses spaces", () => {
    expect(normaliseAnswer("  Ich \t bin\u00a0 hier \n")).toBe("Ich bin hier");
  });

  it("makes quotes straight", () => {
    expect(normaliseAnswer("\u201eHallo\u201c, sagt er.")).toBe('"Hallo", sagt er');
    expect(normaliseAnswer("\u00abJa\u00bb")).toBe('"Ja"');
    expect(normaliseAnswer("Wie geht\u2019s")).toBe("Wie geht's");
    expect(normaliseAnswer("Wie geht\u00b4s")).toBe("Wie geht's");
  });

  it("drops one final full stop", () => {
    expect(normaliseAnswer("Ich bin hier.")).toBe("Ich bin hier");
    expect(normaliseAnswer("Ich bin hier . ")).toBe("Ich bin hier");
  });

  it("keeps other punctuation, an ellipsis and capitals", () => {
    expect(normaliseAnswer("Kommst du?")).toBe("Kommst du?");
    expect(normaliseAnswer("Na ja...")).toBe("Na ja...");
    expect(normaliseAnswer("Am 3. Mai")).toBe("Am 3. Mai");
    expect(normaliseAnswer("Sie")).not.toBe(normaliseAnswer("sie"));
  });
});

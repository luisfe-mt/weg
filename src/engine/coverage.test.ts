// @vitest-environment node
// Node, because the parity test reads the real tables through the script's file loader.
import { describe, expect, it } from "vitest";
import examples from "../../schemas/examples/leveled-text.valid.jsonl?raw";
import { coverage as scriptCoverage, loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { checkCoverage, isShowable, MIN_KNOWN_SHARE, type CoverageTables } from "./coverage";

// A tiny table in the shape of data/lemma/, so the rule tests need no data files.
const lemma = (...pos: string[]) => ({ pos });
const tables: CoverageTables = {
  lemmas: new Map([
    ["der", lemma("article")],
    ["ich", lemma("pron")],
    ["sein", lemma("det", "verb")],
    ["sie", lemma("pron")],
    ["Sie", lemma("pron")],
    ["gehen", lemma("verb")],
    ["hören", lemma("verb")],
    ["gehören", lemma("verb")],
    ["rufen", lemma("verb")],
    ["an", lemma("prep")],
    ["da", lemma("adv")],
    ["Ticket", lemma("noun")],
  ]),
  forms: new Map([
    ["die", ["der"]],
    ["das", ["der"]],
    ["seine", ["sein"]],
    ["ist", ["sein"]],
    ["ging", ["gehen"]],
    ["rufe", ["rufen"]],
    ["gehört", ["gehören", "hören"]],
    ["Sie", ["Sie"]],
  ]),
};

const check = (text: string, ...known: string[]) => checkCoverage(text, new Set(known), tables);

describe("checkCoverage", () => {
  it("counts tokens whose base word is known and lists the others with their count", () => {
    expect(check("Ich ging. Ich ging da!", "ich")).toEqual({
      knownShare: 2 / 5,
      tokenCount: 5,
      unknown: [
        { lemma: "gehen", count: 2 },
        { lemma: "da", count: 1 },
      ],
    });
  });

  it("does not count numbers or punctuation", () => {
    expect(check("Ich, ich – 24 (2023) ___ ich?", "ich")).toEqual({ knownShare: 1, tokenCount: 3, unknown: [] });
  });

  it("counts closed-class words like any other word", () => {
    expect(check("Die ist da.", "sein", "da").unknown).toEqual([{ lemma: "der", count: 1 }]);
    expect(check("Die ist da.", "der", "sein", "da").knownShare).toBe(1);
  });

  it.each(["gehören", "hören"])("counts an ambiguous form as known when %s is known", (known) => {
    expect(check("ich gehört", "ich", known).knownShare).toBe(1);
  });

  it("counts 'sein' as verb or possessive alike", () => {
    expect(check("sein ist seine", "sein").knownShare).toBe(1);
  });

  it("counts 'Sie' as known when either 'Sie' or 'sie' is known", () => {
    for (const known of ["Sie", "sie"]) {
      expect(check("Sie ging. Ging Sie?", "gehen", known).knownShare).toBe(1);
    }
  });

  it("joins a separable verb with a prefix later in the same sentence only", () => {
    const known = ["ich", "der", "anrufen"];
    expect(check("Ich rufe die an.", ...known).unknown).toEqual([{ lemma: "an", count: 1 }]);
    expect(check("Ich rufe die. An!", ...known).unknown.map((u) => u.lemma)).toEqual(["rufen", "an"]);
  });

  it("accepts an inflected form of a taught word the tables lack", () => {
    expect(check("die Mietvertrags", "der", "Mietvertrag").knownShare).toBe(1);
  });

  it("leaves names out of the count but not untaught compounds", () => {
    expect(check("ich Krause Semesterticket", "ich")).toEqual({
      knownShare: 0.5,
      tokenCount: 2,
      unknown: [{ lemma: "Semesterticket", count: 1 }],
    });
  });

  it("reports nothing as known when there is no word to judge", () => {
    for (const text of ["", "24. !", "Krause."]) {
      expect(check(text, "ich")).toEqual({ knownShare: 0, tokenCount: 0, unknown: [] });
    }
  });
});

describe("isShowable", () => {
  const share = (known: number, unknown: number) => check("ich ".repeat(known) + "da ".repeat(unknown), "ich");

  it("shows a text only at 95% known words or more", () => {
    expect(MIN_KNOWN_SHARE).toBe(0.95);
    expect(isShowable(share(19, 1))).toBe(true);
    expect(isShowable(share(20, 0))).toBe(true);
    expect(isShowable(share(18, 1))).toBe(false); // 94.7%
    expect(isShowable(share(189, 11))).toBe(false); // 94.5%
  });

  it("does not show an empty text", () => {
    expect(isShowable(check(""))).toBe(false);
  });
});

describe("parity with scripts/lib/lemma.mjs", () => {
  const data = loadLemmaData();
  const texts = examples
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as { id: string; text: string });
  // Different amounts of vocabulary, so both the known and the unknown paths are compared.
  const knownSets = [0, 100, 1000].map(
    (top) => new Set([...data.lemmas].filter(([, e]) => e.rank <= top).map(([word]) => word)),
  );

  it("reports the same unknown lemmas on the example texts", () => {
    expect(texts.length).toBeGreaterThan(0);
    for (const { id, text } of texts) {
      for (const known of knownSets) {
        const script = scriptCoverage(text, known, data);
        const engine = checkCoverage(text, known, data);
        const unknown = engine.unknown.flatMap((u) => Array<string>(u.count).fill(u.lemma));
        expect(unknown.sort(), id).toEqual([...script.unknown].sort());
        expect(engine.tokenCount, id).toBe(script.tokens);
      }
    }
  });
});

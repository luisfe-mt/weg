import { describe, expect, it } from "vitest";
import { compareWithLine } from "./compare-line";

const LINE = "Am Morgen fahre ich mit dem Rad.";
const marked = (line: string, heard: string) => {
  const result = compareWithLine(line, heard);
  const pick = (words: typeof result.line) => words.filter((w) => w.differs).map((w) => w.word);
  return { heard: pick(result.heard), line: pick(result.line) };
};
const NOTHING = { heard: [], line: [] };

describe("compareWithLine", () => {
  it("does not count capitals or punctuation", () => {
    expect(marked(LINE, "am morgen, fahre ICH mit dem rad!")).toEqual(NOTHING);
    expect(marked("Wie geht's – gut?", "Wie gehts gut")).toEqual(NOTHING);
  });

  it("counts umlauts and ß, however the umlaut is encoded", () => {
    expect(marked("Das ist schön.", "Das ist schon.")).toEqual({ heard: ["schon."], line: ["schön."] });
    expect(marked("Die Straße.", "Die Strasse.")).toEqual({ heard: ["Strasse."], line: ["Straße."] });
    expect(marked("Das ist schön.".normalize("NFC"), "Das ist schön.".normalize("NFD"))).toEqual(NOTHING);
  });

  it("marks only the word left out, not the words after it", () => {
    expect(marked(LINE, "Am Morgen fahre mit dem Rad")).toEqual({ heard: [], line: ["ich"] });
  });

  it("marks only the word added, not the words after it", () => {
    expect(marked(LINE, "Am Morgen fahre ich gern mit dem Rad")).toEqual({ heard: ["gern"], line: [] });
  });

  it("marks a changed word on both sides", () => {
    expect(marked(LINE, "Am Morgen fahre ich mit den Rad")).toEqual({ heard: ["den"], line: ["dem"] });
  });

  it("counts how often a word is said", () => {
    expect(marked("Ich ich.", "Ich.")).toEqual({ heard: [], line: ["ich."] });
  });

  it("marks everything of the other side when one side is empty", () => {
    expect(marked("Ja, gern.", "")).toEqual({ heard: [], line: ["Ja,", "gern."] });
    expect(marked("", "Ja.")).toEqual({ heard: ["Ja."], line: [] });
  });

  it.each([
    ["Ich habe drei Brüder.", "Ich habe 3 Brüder."],
    ["Ich komme um acht Uhr.", "Ich komme um 8 Uhr."],
    ["Ich komme um 8 Uhr.", "Ich komme um acht Uhr."],
    ["Heute ist der dritte Mai.", "Heute ist der 3. Mai."],
    ["Ich habe nur zehn Euro.", "Ich habe nur 10 €."],
    ["Das sind zwanzig Prozent.", "Das sind 20 %."],
  ])("takes a number in digits for its word: %s", (line, heard) => {
    expect(marked(line, heard)).toEqual(NOTHING);
  });

  it.each([
    ["Ich habe nur zehn Euro.", "Ich habe nur 10€."],
    ["Ich habe nur zehn Euro.", "Ich habe nur €10."],
    ["Ich habe nur zehn Euro.", "Ich habe nur € 10."],
    ["Das sind zwanzig Prozent.", "Das sind 20%."],
  ])("takes an attached sign for its word: %s %s", (line, heard) => {
    expect(marked(line, heard)).toEqual(NOTHING);
  });

  it.each([
    ["Ich habe drei.", "Ich habe 3-mal.", ["3-mal."], ["drei."]],
    ["Ich habe drei.", "Ich habe 3%.", ["%."], []],
    ["Ich habe drei Zimmer.", "Ich habe 3er Zimmer.", ["3er"], ["drei"]],
    ["Es sind drei Grad.", "Es sind -3 Grad.", ["-3"], ["drei"]],
    ["Das ist vier.", "Das ist A4.", ["A4."], ["vier."]],
  ])("does not hide what is attached to a number: %s %s", (line, heard, added, missed) => {
    expect(marked(line, heard)).toEqual({ heard: added, line: missed });
  });

  it("still marks a different number", () => {
    expect(marked("Ich komme um acht Uhr.", "Ich komme um 9 Uhr.")).toEqual({ heard: ["9"], line: ["acht"] });
  });

  it("keeps the words as they were written", () => {
    expect(compareWithLine("Ja, gern.", "ja gern").heard.map((w) => w.word)).toEqual(["ja", "gern"]);
  });
});

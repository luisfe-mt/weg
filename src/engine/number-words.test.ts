import { describe, expect, it } from "vitest";
import { saysNumber } from "./number-words";

describe("saysNumber", () => {
  it.each([
    ["null", "0"],
    ["drei", "3"],
    ["eine", "1"],
    ["sechzehn", "16"],
    ["dreißig", "30"],
    ["einundzwanzig", "21"],
    ["hundert", "100"],
    ["einhunderteins", "101"],
    ["zweihundertfünfzig", "250"],
    ["tausend", "1.000"],
    ["einundzwanzigtausend", "21000"],
    ["zweitausendsechsundzwanzig", "2026"],
    ["neunzehnhundertneunzig", "1990"],
    ["dritten", "3."],
    ["erste", "1."],
    ["siebte", "7."],
    ["zwölften", "12"],
    ["zwanzigsten", "20."],
    ["hundertdritte", "103."],
  ])("takes %s for %s", (word, written) => {
    expect(saysNumber(word, written)).toBe(true);
  });

  it.each([
    ["drei", "4"],
    ["dreizehn", "30"],
    ["dritte", "4."],
    ["drei", "8:30"],
    ["fünfunddreißig", "3,5"],
    ["drei", "drei"],
    ["rad", "8"],
    ["drei", "3-mal"],
    ["drei", "3%"],
    ["drei", "3er"],
    ["drei", "-3"],
    ["drei", "−3"],
    ["vier", "A4"],
    ["zehn", "10€"],
  ])("does not take %s for %s", (word, written) => {
    expect(saysNumber(word, written)).toBe(false);
  });

  it.each(["3", "3.", "3,", "3!", "3?", "(3)", "„3“", '"3".', "»3«", "3…"])("looks past the punctuation of %s", (written) => {
    expect(saysNumber("drei", written)).toBe(true);
  });
});

import { describe, expect, it, vi } from "vitest";
import { createGrammarCheck } from "./grammar-check";

const sentence = "Ich habe gestern ein Apfel gegessen, weil ich habe Hunger.";

// Recorded from https://api.languagetool.org/v2/check for the sentence above (LanguageTool 6.9),
// with the fields the adapter does not read cut down.
const recorded = {
  software: { name: "LanguageTool", version: "6.9-SNAPSHOT", apiVersion: 1 },
  language: { name: "German (Germany)", code: "de-DE" },
  matches: [
    {
      message: "Prüfen Sie, ob hier der Akkusativ oder Dativ zu verwenden ist.",
      shortMessage: "",
      replacements: [{ value: "einen Apfel" }],
      offset: 17,
      length: 9,
      context: { text: sentence, offset: 17, length: 9 },
      sentence,
      rule: {
        id: "OBJECT_AGREEMENT",
        issueType: "uncategorized",
        category: { id: "GRAMMAR", name: "Grammatik" },
      },
    },
  ],
};

const online = { get: async () => undefined };

const answering = (body: unknown) =>
  createGrammarCheck(online, (async () => (typeof body === "string" ? body : JSON.stringify(body))) as never);

/** The recorded answer with some fields of its one match replaced. */
const withMatch = (change: Record<string, unknown>) => ({ matches: [{ ...recorded.matches[0], ...change }] });

describe("grammar check adapter", () => {
  it("sends the text to the Rust command and reads the matches", async () => {
    const invoke = vi.fn(async () => JSON.stringify(recorded));
    await expect(createGrammarCheck(online, invoke as never).check(sentence)).resolves.toEqual([
      {
        offset: 17,
        length: 9,
        message: "Prüfen Sie, ob hier der Akkusativ oder Dativ zu verwenden ist.",
        replacements: ["einen Apfel"],
        ruleId: "OBJECT_AGREEMENT",
        categoryId: "GRAMMAR",
      },
    ]);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("grammar_check", { text: sentence });
  });

  it("sanitises every string it returns", async () => {
    // A right-to-left override, a zero-width space and a NUL: all invisible.
    const dirty = (value: string) => `\u202E${value}\u200B\u0000`;
    const [match] = await answering(
      withMatch({
        message: dirty("<script>x</script>"),
        replacements: [{ value: dirty("einen") }, { value: dirty("ein") }],
        rule: { id: dirty("RULE"), category: { id: dirty("CAT") } },
      }),
    ).check(sentence);
    expect(match).toMatchObject({
      message: "<script>x</script>",
      replacements: ["einen", "ein"],
      ruleId: "RULE",
      categoryId: "CAT",
    });
  });

  it.each([
    ["not JSON", "<html>"],
    ["null", null],
    ["no matches", {}],
    ["a match that is not an object", { matches: ["x"] }],
    ["no message", withMatch({ message: undefined })],
    ["a numeric replacement", withMatch({ replacements: [{ value: 1 }] })],
    ["no rule category", withMatch({ rule: { id: "R" } })],
    ["a negative offset", withMatch({ offset: -1 })],
    ["a fractional length", withMatch({ length: 1.5 })],
    ["a match past the end of the text", withMatch({ offset: sentence.length, length: 1 })],
  ])("refuses an answer with %s", async (_name, body) => {
    await expect(answering(body).check(sentence)).rejects.toThrow("cannot read");
  });

  it("rejects with the kind of failure", async () => {
    const check = createGrammarCheck(online, (() => Promise.reject({ kind: "rate_limited" })) as never);
    await expect(check.check(sentence)).rejects.toThrow("Grammar check failed: rate_limited");
  });
});

describe("grammar check in offline mode", () => {
  it.each([
    ["is on", async () => true],
    ["cannot be read", () => Promise.reject(new Error("unreadable"))],
  ])("sends nothing when the setting %s", async (_name, get) => {
    const invoke = vi.fn();
    const check = createGrammarCheck({ get: get as never }, invoke as never);

    await expect(check.check(sentence)).rejects.toThrow();
    expect(invoke).not.toHaveBeenCalled();
  });
});

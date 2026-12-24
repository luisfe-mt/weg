// @vitest-environment node
// Node, because these tests read the real curriculum, lemma tables and name list from disk.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { listSublevels } from "../content/curriculum";
import { measureText, MAX_LISTED_WORDS, parseNames, textRequest, TEXT_WORDS, type TextTask } from "./text-request";

const tables = loadLemmaData();
const prompt = readFileSync("prompts/generator.md", "utf8");
const names = parseNames(readFileSync("data/names/de-names.tsv", "utf8"));

const task: TextTask = {
  sublevel: "A1.1",
  cefrLevel: "A1",
  theme: "Familie",
  grammar: [{ id: "g", title: "Satz" }],
  known: ["und", "zum Beispiel", "ich"],
  sublevelWords: ["Wohnung", "Amt"],
  newLemmas: ["neu"],
};

describe("textRequest", () => {
  it("asks for the app's length and text type, and lists every known word, a phrase as its words", () => {
    const { request, known } = textRequest(task);
    expect(request).toEqual({
      sublevel: "A1.1",
      textType: "description",
      theme: "Familie",
      grammar: task.grammar,
      words: TEXT_WORDS.A1,
      allowedWordsAre: "every word the learner knows",
      allowedWords: ["Beispiel", "ich", "und", "zum"],
    });
    expect([...known].sort()).toEqual(["Beispiel", "ich", "und", "zum"]);
  });

  it.each([
    [MAX_LISTED_WORDS, "every word the learner knows"],
    [MAX_LISTED_WORDS + 1, "this sublevel's theme words only"],
  ])("lists all of %i known words, or else the sublevel's and today's", (size, meaning) => {
    const learned = Array.from({ length: size }, (_, i) => `w${i}`);
    const { request, known } = textRequest({ ...task, known: learned });

    expect(request.allowedWordsAre).toBe(meaning);
    expect(request.allowedWords).toEqual(size > MAX_LISTED_WORDS ? ["Amt", "Wohnung", "neu"] : [...learned].sort());
    // The text is still measured against everything the learner knows.
    expect(known.size).toBe(size);
  });

  // The limit: the free tier gives 8,000 tokens a minute and the answer may take 3,000 of them.
  // A token of this JSON is about 3.5 characters, so 14,000 characters are about 4,000 tokens.
  it("stays under 14,000 characters for a learner who knows every word through C1.2", () => {
    const sublevels = listSublevels();
    const everything = sublevels.flatMap((s) => s.vocabulary.map((v) => v.lemma));
    expect(sublevels.at(-1)!.id).toBe("C1.2");
    for (const sublevel of sublevels) {
      const { request } = textRequest({
        ...task,
        sublevel: sublevel.id,
        cefrLevel: sublevel.cefrLevel,
        known: everything,
        sublevelWords: sublevel.vocabulary.map((v) => v.lemma),
        newLemmas: everything.slice(-10),
      });
      // The largest request: a repair of the longest draft that is sent back.
      const message = JSON.stringify({
        ...request,
        draft: "Wohnung ".repeat(2 * request.words),
        replaceWords: Array.from({ length: 30 }, () => "Wohnung"),
      });
      // The whole prompt file, a little more than what is sent of it.
      expect(prompt.length + message.length, sublevel.id).toBeLessThan(14_000);
    }
  });
});

describe("the Generator prompt", () => {
  it("allows only names the app does not count against the learner", () => {
    const [, people, places] = /for people ([^;]+); for places ([^.]+)\./.exec(prompt)!;
    const allowed = `${people}, ${places}`.split(/, | and /);
    expect(allowed.length).toBeGreaterThan(10);
    for (const name of allowed) {
      // At the start of a sentence and inside one.
      const { result } = measureText(`${name} und ${name}`, { words: 3, known: new Set(["und"]), tables, names });
      expect(result, name).toMatchObject({ unknown: [], names: [name, name] });
    }
  });

  it("asks for a length the app shows, at every level", () => {
    const [, more, less] = /no more than "words" plus (\d+) words and no fewer than "words" minus (\d+)/.exec(prompt)!;
    const measure = { known: new Set<string>(), tables, names };
    for (const words of Object.values(TEXT_WORDS)) {
      for (const length of [words - Number(less), words + Number(more)]) {
        expect(measureText("Amt ".repeat(length), { ...measure, words }).badLength, `${length} of ${words}`).toBe(false);
      }
    }
  });
});

describe("the name list", () => {
  const known = new Set(["in", "wohnen"]);
  const measure = (text: string) => measureText(text, { words: 2, known, tables, names }).result;

  it.each(["Anna", "Berlin", "Jonas", "Deutschland"])("does not count %s", (name) => {
    expect(measure(`${name} wohnt`)).toMatchObject({ names: [name], unknown: [], knownShare: 1 });
  });

  it.each(["Mensaamt", "Kautionsgeld"])("still counts %s as unknown", (word) => {
    expect(measure(`in ${word}`).unknown).toEqual([{ lemma: word, count: 1 }]);
  });

  it("holds no word that the lemma tables also know as something else", () => {
    expect([...names].filter((name) => tables.forms.has(name) || tables.lemmas.has(name))).toEqual([]);
    expect(names.has("name")).toBe(false);
  });
});

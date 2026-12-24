// @vitest-environment node
// Node, to read the real curriculum, word tables and name list from disk.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { GeneratorInput } from "../ports/ai-gateway";
import type { Card } from "../ports/card-store";
import { createScriptedAiGateway } from "../test/fakes/ai-gateway";
import { createFixedClock } from "../test/fakes/clock";
import { createCardStore, createKnownLemmas, createLemmaSource, createTextStore } from "../test/fakes/stores";
import { updateKnownWords } from "./known";
import { getTodaysText } from "./reading";
import { listedWords, MAX_LISTED_WORDS, measureText, parseNames, textRequest, TEXT_WORDS } from "./text-request";

const tables = loadLemmaData();
const prompt = readFileSync("prompts/generator.md", "utf8").replace(/\r\n/g, "\n");
const names = parseNames(readFileSync("data/names/de-names.tsv", "utf8"));
const sublevels = listSublevels();
const NEW_PER_DAY = 10;
const CLOSED_CLASS = ["article", "pronoun", "preposition", "conjunction", "particle"];

const item = (lemma: string, frequencyRank: number, pos = "noun") => ({ lemma, frequencyRank, pos }) as VocabularyItem;
const teaching = (...vocabulary: VocabularyItem[]): Sublevel => ({ ...getSublevel("A2.2"), vocabulary });
const lemmasOf = (s: Sublevel) => [...new Set(s.vocabulary.map((v) => v.lemma))];

const card = (lemma: string): Card => ({
  itemId: lemma,
  direction: "production",
  lemma,
  state: "review",
  due: "2026-01-15T09:00:00.000Z",
  stability: 1,
  difficulty: 1,
  scheduledDays: 1,
  learningSteps: 0,
  reps: 1,
  lapses: 0,
  lastReview: null,
  suspended: false,
});

/** The words #145 counts as known, and what the app then sends to the Generator. */
async function ask(sublevel: Sublevel, learned: readonly string[], newLemmas: readonly string[], text = "ich") {
  const earlierSublevels = sublevels.filter((s) => s.order < sublevel.order);
  const known = createKnownLemmas();
  const cards = createCardStore();
  await cards.save(learned.map(card));
  await updateKnownWords(sublevel, sublevels, { known, cards });

  const ai = createScriptedAiGateway({ generator: [{ title: "Titel", text }] });
  const shown = await getTodaysText(
    {
      sublevel,
      earlierSublevels,
      theme: sublevel.themes[0]!,
      grammar: sublevel.grammar[0]!,
      newLemmas,
    },
    { ai, known, texts: createTextStore(), lemmas: createLemmaSource(tables), clock: createFixedClock() },
  );

  const request = ai.calls[0]!.input as GeneratorInput;
  const closedClass = [...earlierSublevels, sublevel]
    .flatMap((s) => s.vocabulary)
    .filter((v) => CLOSED_CLASS.includes(v.pos))
    .map((v) => v.lemma);
  return { shown, request, knows: new Set([...(await known.all()), ...newLemmas, ...closedClass]), earlierSublevels };
}

describe("listedWords", () => {
  const sublevel = teaching(item("Zug", 9000), item("Amt", 8000));
  const earlier = teaching(...Array.from({ length: MAX_LISTED_WORDS }, (_, i) => item(`w${i}`, i + 1)));
  const known = new Set([...lemmasOf(earlier), "Zug", "Amt"]);
  const list = (more: Partial<Parameters<typeof listedWords>[0]> = {}) =>
    listedWords({ known, newLemmas: [], sublevel, earlierSublevels: [earlier], lemmas: new Map(), ...more });

  it("keeps this sublevel's words, however rare, and cuts the rarest earlier ones", () => {
    const listed = list();
    expect(listed).toHaveLength(MAX_LISTED_WORDS);
    expect(listed).toEqual([...listed].sort());
    expect(listed).toEqual(expect.arrayContaining(["Zug", "Amt", "w0", "w897"]));
    expect(listed).not.toContain("w898");
    expect(listed).not.toContain("w899");
  });

  it("puts today's new words first, even ones taught nowhere", () => {
    const listed = list({ known: new Set([...known, "Xylofon"]), newLemmas: ["Xylofon"] });
    expect(listed).toContain("Xylofon");
    expect(listed).not.toContain("w897");
  });

  it("ranks a known word of no sublevel up to today by the word tables, and unranked words last", () => {
    const entry = { rank: 5, perMillion: 1, pos: [], genders: [], plurals: [] };
    const listed = list({ known: new Set([...known, "oft", "nie"]), lemmas: new Map([["oft", entry]]) });
    expect(listed).toContain("oft");
    expect(listed).not.toContain("nie");
    expect(listed).not.toContain("w897");
  });

  it("breaks a tie in rank by the spelling", () => {
    const tied = teaching(...Array.from({ length: MAX_LISTED_WORDS + 1 }, (_, i) => item(`t${1000 + i}`, 7)));
    const words = lemmasOf(tied);
    // Given backwards, so that the order they arrive in cannot decide.
    const listed = list({ known: new Set([...words].reverse()), sublevel: teaching(), earlierSublevels: [tied] });
    expect(listed).toEqual(words.slice(0, MAX_LISTED_WORDS));
  });

  it.each([
    ["before", [1, 9000]],
    ["after", [9000, 1]],
  ])("takes the better rank of a word taught twice, the better one %s", (_, [first, second]) => {
    const twice = [teaching(item("Bank", first!)), earlier, teaching(item("Bank", second!))];
    const listed = list({ known: new Set([...known, "Bank"]), sublevel: teaching(), earlierSublevels: twice });
    expect(listed).toContain("Bank");
    expect(listed).not.toContain("w899");
  });
});

// The start, the middle and the last day of each sublevel, with the words #145 counts as known.
const days = sublevels.flatMap((sublevel) => {
  const words = lemmasOf(sublevel);
  const before = { start: 0, middle: Math.floor(words.length / 2), end: words.length - NEW_PER_DAY };
  return Object.entries(before).map(([day, n]) => ({
    name: `${sublevel.id} ${day}`,
    sublevel,
    learned: words.slice(0, n),
    fresh: words.slice(n, n + NEW_PER_DAY),
  }));
});

describe("the Generator's word list", () => {
  it.each(days)("holds only known words, the nearest to today first: $name", async ({ sublevel, learned, fresh }) => {
    const { request, knows, earlierSublevels } = await ask(sublevel, learned, fresh);
    const listed = new Set(request.allowedWords);

    expect(request.allowedWordsAre).toBe("every word the learner knows");
    expect(request.allowedWords.filter((w) => !knows.has(w))).toEqual([]);
    expect(listed.size).toBe(Math.min(MAX_LISTED_WORDS, knows.size));
    expect(request.allowedWords).toHaveLength(listed.size);
    expect([...fresh, ...learned].filter((w) => !listed.has(w))).toEqual([]);

    // Of the earlier words, none left out is more frequent than one that is listed.
    const ranks = new Map(
      earlierSublevels.flatMap((s) => s.vocabulary).map((v) => [v.lemma, v.frequencyRank] as const),
    );
    const here = new Set([...fresh, ...lemmasOf(sublevel)]);
    const others = [...knows].filter((w) => !here.has(w));
    const rankIn = (words: string[]) => words.map((w) => ranks.get(w) ?? Infinity);
    const worstListed = Math.max(0, ...rankIn(others.filter((w) => listed.has(w))));
    const bestLeftOut = Math.min(Infinity, ...rankIn(others.filter((w) => !listed.has(w))));
    expect(worstListed).toBeLessThanOrEqual(bestLeftOut);

    // About 3,000 tokens. A list that outgrew this would no longer fit a free-tier minute.
    expect(JSON.stringify(request).length).toBeLessThan(12_000);
  });

  // A word tapped in a text, or a card carried over, can come from any sublevel.
  it("always lists a new word from another sublevel", async () => {
    const tapped = lemmasOf(getSublevel("C1.2")).slice(-NEW_PER_DAY);
    const { request, knows } = await ask(getSublevel("B2.1"), [], tapped);

    expect(knows.size).toBeGreaterThan(MAX_LISTED_WORDS);
    expect(tapped.filter((w) => !request.allowedWords.includes(w))).toEqual([]);
  });

  it("lets a new A2.2 learner read a letter's greetings", async () => {
    const letter = "Vielen Dank und bis nächste Woche! Liebe Grüße ".repeat(6);
    const { shown } = await ask(getSublevel("A2.2"), [], [], letter);
    expect(shown).toMatchObject({ kind: "text", coverage: 1, unknown: [] });
  });

  it.each(["A1.1", "A2.2"] as const)("holds only known words when %s cards are from other sublevels", async (id) => {
    const learned = [...lemmasOf(getSublevel("B1.2")), ...lemmasOf(getSublevel("C1.1"))];
    const fresh = lemmasOf(getSublevel(id)).slice(0, NEW_PER_DAY);
    const { request, knows } = await ask(getSublevel(id), learned, fresh);

    expect(request.allowedWords.filter((w) => !knows.has(w))).toEqual([]);
    expect(request.allowedWords).toHaveLength(Math.min(MAX_LISTED_WORDS, knows.size));
    expect(fresh.filter((w) => !request.allowedWords.includes(w))).toEqual([]);
  });
});

describe("textRequest", () => {
  // The limit: the free tier gives 8,000 tokens a minute and the answer may take 3,000 of them.
  // A token of this JSON is about 3.5 characters, so 16,000 characters are about 4,600 tokens.
  it("stays under 16,000 characters for a learner who knows every word through C1.2", () => {
    const everything = sublevels.flatMap((s) => s.vocabulary.map((v) => v.lemma));
    expect(sublevels.at(-1)!.id).toBe("C1.2");
    for (const sublevel of sublevels) {
      const { request } = textRequest({
        sublevel,
        earlierSublevels: sublevels.filter((s) => s.order < sublevel.order),
        theme: sublevel.themes[0]!,
        grammar: sublevel.grammar[0]!,
        learned: everything,
        newLemmas: everything.slice(-10),
        tables,
      });
      // The largest request: a repair of the longest draft that is sent back.
      const message = JSON.stringify({
        ...request,
        draft: "Wohnung ".repeat(2 * request.words),
        replaceWords: Array.from({ length: 30 }, () => "Wohnung"),
      });
      // What is sent of the prompt file: all but its front matter.
      expect(prompt.split("\n---\n")[1]!.length + message.length, sublevel.id).toBeLessThan(16_000);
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
      const { result } = measureText(`${name} und ${name}`, { words: 3, readable: new Set(["und"]), tables, names });
      expect(result, name).toMatchObject({ unknown: [], names: [name, name] });
    }
  });

  it("asks for a length the app shows, at every level", () => {
    const [, more, less] = /no more than "words" plus (\d+) words and no fewer than "words" minus (\d+)/.exec(prompt)!;
    const measure = { readable: new Set<string>(), tables, names };
    for (const words of Object.values(TEXT_WORDS)) {
      for (const length of [words - Number(less), words + Number(more)]) {
        expect(measureText("Amt ".repeat(length), { ...measure, words }).badLength, `${length} of ${words}`).toBe(false);
      }
    }
  });
});

describe("the name list", () => {
  const known = new Set(["in", "wohnen"]);
  const measure = (text: string) => measureText(text, { words: 2, readable: known, tables, names }).result;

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

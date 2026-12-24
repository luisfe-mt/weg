import { describe, expect, it, vi } from "vitest";
import { getSublevel } from "../content/curriculum";
import type { Sublevel, VocabularyItem } from "../content/types";
import type { GeneratorInput } from "../ports/ai-gateway";
import type { LemmaTables } from "../ports/lemma-source";
import { aiError, createScriptedAiGateway, type Script } from "../test/fakes/ai-gateway";
import { createFixedClock } from "../test/fakes/clock";
import { createKnownLemmas, createLemmaSource, createTextStore } from "../test/fakes/stores";
import { getTodaysText, shadowLines, type ReadingInput } from "./reading";

const entry = { rank: 1, perMillion: 1, pos: ["adv"], genders: [], plurals: [] };
const tables: LemmaTables = {
  lemmas: new Map(["ich", "da", "dort", "neu", "der", "weil"].map((word) => [word, entry])),
  forms: new Map([["die", ["der"]]]),
};

const a22 = getSublevel("A2.2");
const word = (lemma: string, pos: string) => ({ lemma, pos }) as VocabularyItem;
const item = (lemma: string, frequencyRank: number) => ({ lemma, frequencyRank, pos: "noun" }) as VocabularyItem;
const sublevel: Sublevel = { ...a22, vocabulary: [word("weil", "conjunction"), word("dort", "adverb")] };
const earlier: Sublevel = { ...a22, id: "A1.1", vocabulary: [word("der", "article")] };
const theme = a22.themes[0]!;
const grammar = a22.grammar[0]!;

const input: ReadingInput = {
  sublevel,
  earlierSublevels: [earlier],
  theme,
  grammar,
  newLemmas: ["neu"],
};

/**
 * A text of `known` words the learner knows and `unknown` ones ("da") they do not, four times
 * each: at A2.2 80 words are asked for, so 40 to 160 may be shown.
 */
const mix = (known: number, unknown: number) => `${"ich ".repeat(4 * known)}${"da ".repeat(4 * unknown)}`.trim();
const reply = (text: string, title = "Titel") => ({ title, text });

function setup(generator: NonNullable<Script["generator"]> = []) {
  const ai = createScriptedAiGateway({ generator });
  const texts = createTextStore();
  const deps = {
    ai,
    texts,
    lemmas: createLemmaSource(tables),
    known: createKnownLemmas(["ich"]),
    clock: createFixedClock(),
  };
  const asked = () => ai.calls.map((call) => call.input as GeneratorInput);
  return { deps, texts, asked };
}

const cache = (texts: ReturnType<typeof createTextStore>, text: string, createdAt: string, sublevelId = "A2.2") =>
  texts.save({
    sublevelId,
    themeId: theme.id,
    grammarPointId: grammar.id,
    title: `von ${createdAt}`,
    text,
    coverage: 1,
    model: "old-model",
    promptVersion: "0.9.0",
    createdAt,
  });

describe("getTodaysText", () => {
  it("asks for today's theme and grammar with the known words, the new ones and the closed-class ones", async () => {
    const { deps, asked } = setup([reply(mix(20, 0))]);
    await getTodaysText(input, deps);

    expect(asked()).toEqual([
      {
        sublevel: "A2.2",
        textType: "description",
        theme: theme.title.de,
        grammar: [{ id: grammar.id, title: grammar.title.de }],
        words: 80,
        allowedWordsAre: "every word the learner knows",
        // "dort" is taught in this sublevel but is an adverb the learner has no card for.
        allowedWords: ["der", "ich", "neu", "weil"],
      },
    ]);
  });

  it("counts today's new words and the closed-class words as known", async () => {
    const { deps } = setup([reply("Die neu weil ich. ".repeat(12))]);
    expect(await getTodaysText(input, deps)).toMatchObject({ kind: "text", coverage: 1, unknown: [] });
  });

  it("does not count the words of a phrase the learner has not met", async () => {
    const draft = `${mix(17, 0)}${" Reise".repeat(8)}`;
    const { deps, asked } = setup([reply(draft), reply(mix(20, 0))]);
    const vocabulary = [...sublevel.vocabulary, word("gute Reise", "phrase")];
    await getTodaysText({ ...input, sublevel: { ...sublevel, vocabulary } }, deps);

    expect(asked()[1]).toMatchObject({ replaceWords: ["Reise"] });
  });

  it("counts the words of a known phrase, and still offers the phrase whole", async () => {
    const { deps, asked } = setup([reply(`${mix(17, 0)} Dank Woche Zug`)]);
    await deps.known.add(["Vielen Dank"]);

    const result = await getTodaysText({ ...input, newLemmas: ["nächste Woche", "der Zug"] }, deps);
    expect(result).toMatchObject({ kind: "text", coverage: 1, unknown: [] });
    expect(asked()).toHaveLength(1);
    expect(asked()[0]!.allowedWords).toEqual(["Vielen Dank", "der", "der Zug", "ich", "nächste Woche", "weil"]);
  });

  it("passes a text with a known word outside the 900 listed, without a repair", async () => {
    const rare = item("Zebra", 9000);
    const common = Array.from({ length: 900 }, (_, i) => item(`w${i}`, i + 1));
    const { deps, asked } = setup([reply(`${mix(19, 0)} Zebra`)]);
    await deps.known.add([...common.map((v) => v.lemma), rare.lemma]);

    const result = await getTodaysText(
      { ...input, earlierSublevels: [{ ...earlier, vocabulary: [...common, rare] }] },
      deps,
    );
    expect(asked()[0]!.allowedWords).not.toContain("Zebra");
    expect(result).toMatchObject({ kind: "text", coverage: 1, unknown: [] });
    expect(asked()).toHaveLength(1);
  });

  it("returns and stores a passing text with what produced it", async () => {
    const text = `${mix(19, 0)}. Da! Da da da.`;
    const { deps, texts } = setup([reply(text, "Hallo")]);

    expect(await getTodaysText(input, deps)).toEqual({
      kind: "text",
      fromCache: false,
      textId: "text-1",
      title: "Hallo",
      text,
      coverage: 0.95,
      model: "fake-model",
      promptVersion: "0.0.0",
      unknown: [{ lemma: "da", count: 4 }],
      shadowLines: ["Da!", "Da da da."],
    });
    expect(await texts.list({ sublevelId: "A2.2" })).toEqual([
      {
        id: "text-1",
        sublevelId: "A2.2",
        themeId: theme.id,
        grammarPointId: grammar.id,
        title: "Hallo",
        text,
        coverage: 0.95,
        model: "fake-model",
        promptVersion: "0.0.0",
        createdAt: "2026-01-15T09:00:00.000Z",
      },
    ]);
  });

  it("repairs a text under 95% and never returns it (90%, 93%, then 96%)", async () => {
    const [at90, at93, at96] = [mix(18, 2), mix(14, 1), mix(24, 1)];
    const { deps, texts, asked } = setup([reply(at90), reply(at93), reply(at96)]);

    expect(await getTodaysText(input, deps)).toMatchObject({ kind: "text", text: at96, coverage: 0.96 });
    expect(asked().map(({ draft, replaceWords }) => ({ draft, replaceWords }))).toEqual([
      { draft: undefined, replaceWords: undefined },
      { draft: at90, replaceWords: ["da"] },
      { draft: at93, replaceWords: ["da"] },
    ]);
    expect((await texts.list({ sublevelId: "A2.2" })).map((t) => t.text)).toEqual([at96]);
  });

  it("stops after 3 tries and returns none when nothing is cached", async () => {
    // A fourth, passing reply is waiting: it must not be asked for.
    const { deps, texts, asked } = setup([reply(mix(9, 1)), reply(mix(9, 1)), reply(mix(9, 1)), reply(mix(20, 0))]);

    expect(await getTodaysText(input, deps)).toEqual({ kind: "none" });
    expect(asked()).toHaveLength(3);
    expect(await texts.list({ sublevelId: "A2.2" })).toEqual([]);
  });

  it("counts an unknown capitalised word as unknown and asks for it to be replaced", async () => {
    const draft = `${mix(10, 0)}${" Mensaamt".repeat(4)}`;
    const { deps, asked } = setup([reply(draft), reply(mix(20, 0))]);
    await getTodaysText(input, deps);

    expect(asked()[1]).toMatchObject({ draft, replaceWords: ["Mensaamt"] });
  });

  it("does not count a name on the list, and still counts a word that is on none", async () => {
    const { deps, asked } = setup([reply(`${mix(10, 0)} ${"Mensaamt ".repeat(4)}`), reply(`${mix(10, 0)} ${"Anna ".repeat(4)}`)]);
    deps.lemmas = createLemmaSource({ ...tables, names: new Set(["Anna"]) });

    expect(await getTodaysText(input, deps)).toMatchObject({ kind: "text", coverage: 1, unknown: [] });
    expect(asked()[1]).toMatchObject({ replaceWords: ["Mensaamt"] });
  });

  it.each([
    ["an empty text", "", "too short", 0],
    ["a text far longer than asked for", mix(41, 0), "too long", 164],
    ["an oversized text with unknown words", mix(40, 5), "too long", 180],
    ["a text under half the length asked for", mix(9, 0), "too short", 36],
    ["a short text with unknown words", mix(8, 1), "too short", 36],
  ])("refuses %s, stores nothing of it and says what was wrong", async (_, bad, problem, had) => {
    const { deps, texts, asked } = setup([reply(bad), reply(mix(40, 0))]);

    expect(await getTodaysText(input, deps)).toMatchObject({ kind: "text", text: mix(40, 0) });
    // The first request and the numbers: nothing the model wrote goes back.
    expect(asked()[1]).toEqual({ ...asked()[0], lengthProblem: { problem, had, wanted: 80 } });
    expect((await texts.list({ sublevelId: "A2.2" })).map((t) => t.text)).toEqual([mix(40, 0)]);
  });

  it("asks afresh after a draft with no word to judge", async () => {
    const { deps, asked } = setup([reply("1 ".repeat(80)), reply(mix(40, 0))]);
    await getTodaysText(input, deps);

    expect(asked()[1]).toEqual(asked()[0]);
  });

  it("repairs the words of the next draft once its length is right", async () => {
    const draft = mix(18, 2);
    const { deps, asked } = setup([reply(mix(41, 0)), reply(draft), reply(mix(40, 0))]);
    await getTodaysText(input, deps);

    expect(asked()[2]).toEqual({ ...asked()[0], draft, replaceWords: ["da"] });
  });

  it("shows a text of exactly half the length asked for", async () => {
    const { deps } = setup([reply(mix(10, 0))]);
    expect(await getTodaysText(input, deps)).toMatchObject({ kind: "text", text: mix(10, 0) });
  });

  it("counts a short text as a failed try", async () => {
    const { deps, asked } = setup([reply("ich"), reply("ich"), reply("ich"), reply(mix(20, 0))]);

    expect(await getTodaysText(input, deps)).toEqual({ kind: "none" });
    expect(asked()).toHaveLength(3);
  });

  it("skips a cached text that is too short for an older full one", async () => {
    const { deps, texts } = setup([aiError("offline")]);
    await cache(texts, mix(10, 0), "2026-01-10T09:00:00.000Z");
    await cache(texts, mix(9, 0), "2026-01-11T09:00:00.000Z");

    expect(await getTodaysText(input, deps)).toMatchObject({ fromCache: true, text: mix(10, 0) });
  });

  it.each(["offline", "role-blocked", "invalid-output"] as const)(
    "goes to the cache at once when the gateway fails: %s",
    async (kind) => {
      const { deps, texts, asked } = setup([aiError(kind), reply(mix(20, 0))]);
      await cache(texts, mix(19, 1), "2026-01-14T09:00:00.000Z");

      expect(await getTodaysText(input, deps)).toEqual({
        kind: "text",
        fromCache: true,
        textId: "text-1",
        title: "von 2026-01-14T09:00:00.000Z",
        text: mix(19, 1),
        coverage: 0.95,
        model: "old-model",
        promptVersion: "0.9.0",
        unknown: [{ lemma: "da", count: 4 }],
        shadowLines: [],
      });
      expect(asked()).toHaveLength(1);
    },
  );

  it("takes the newest cached text of the sublevel that still passes today", async () => {
    const { deps, texts } = setup([aiError("network")]);
    await cache(texts, mix(20, 0), "2026-01-10T09:00:00.000Z");
    await cache(texts, mix(21, 0), "2026-01-11T09:00:00.000Z");
    // Stored as fully known, but not for this learner today.
    await cache(texts, mix(18, 2), "2026-01-12T09:00:00.000Z");
    await cache(texts, mix(22, 0), "2026-01-13T09:00:00.000Z", "A1.1");

    expect(await getTodaysText(input, deps)).toMatchObject({ fromCache: true, text: mix(21, 0) });
  });

  it("uses the cache after 3 failed tries", async () => {
    const { deps, texts } = setup([reply(mix(9, 1)), reply(mix(9, 1)), reply(mix(9, 1))]);
    await cache(texts, mix(20, 0), "2026-01-10T09:00:00.000Z");

    expect(await getTodaysText(input, deps)).toMatchObject({ fromCache: true, text: mix(20, 0) });
  });

  it("returns none when the gateway fails and no cached text passes", async () => {
    const { deps, texts } = setup([aiError("offline")]);
    await cache(texts, mix(9, 1), "2026-01-10T09:00:00.000Z");
    await cache(texts, `${mix(10, 0)}${" Mensaamt".repeat(4)}`, "2026-01-11T09:00:00.000Z");

    expect(await getTodaysText(input, deps)).toEqual({ kind: "none" });
  });

  it.each([
    ["the call fails", () => Promise.reject(aiError("network"))],
    ["a reply still arrives", () => Promise.resolve({ output: reply(mix(20, 0)), model: "m", promptVersion: "1" })],
  ])("rejects, and stores nothing, when aborted while %s", async (_, finish) => {
    const { deps, texts } = setup();
    await cache(texts, mix(20, 0), "2026-01-10T09:00:00.000Z");
    const controller = new AbortController();
    const complete = vi.spyOn(deps.ai, "complete").mockImplementation(() => {
      controller.abort(new Error("left the screen"));
      return finish();
    });

    await expect(getTodaysText({ ...input, signal: controller.signal }, deps)).rejects.toThrow("left the screen");
    expect(complete.mock.calls[0]?.[2]?.signal).toBe(controller.signal);
    expect(await texts.list({ sublevelId: "A2.2" })).toHaveLength(1);
  });

  it("makes no call when already aborted", async () => {
    const { deps, asked } = setup([reply(mix(20, 0))]);
    const signal = AbortSignal.abort(new Error("left the screen"));

    await expect(getTodaysText({ ...input, signal }, deps)).rejects.toThrow("left the screen");
    expect(asked()).toEqual([]);
  });
});

describe("shadowLines", () => {
  const sentence = (words: number) => `${"ja ".repeat(words).trim()}.`;

  it("takes the first 5 sentences of 15 words or fewer", () => {
    expect(shadowLines(`Eins. ${sentence(16)} ${sentence(15)} Zwei? Drei! Vier… Fünf.`)).toEqual([
      "Eins.",
      sentence(15),
      "Zwei?",
      "Drei!",
      "Vier…",
    ]);
  });

  it("splits lines, drops the dash of a dialogue turn and skips what has no word", () => {
    expect(shadowLines("– Hallo\n\n– Wie geht's? – …\nTschüss")).toEqual(["Hallo", "Wie geht's?", "Tschüss"]);
  });

  it("does not end a sentence after a date or an abbreviation", () => {
    expect(shadowLines("Am 3. Mai gibt es z. B. Kuchen. Er sagt: „Komm!“ Gut.")).toEqual([
      "Am 3. Mai gibt es z. B. Kuchen.",
      "Er sagt: „Komm!“",
      "Gut.",
    ]);
  });
});

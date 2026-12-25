// @vitest-environment node
// The Generator eval measures what a learner gets: these tests hold it to the app's rules.
// No model is called: the client is a fake.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GeneratorInput } from "../../src/ports/ai-gateway.ts";
import { RateLimitedClient } from "../lib/client.ts";
import { gold, loadPrompt, loadSpecs } from "../lib/data.ts";
import { resultsFile, runOptions } from "../lib/options.ts";
import { renderScoreboard, servingModel, type Summary } from "../scoreboard.ts";
import { GENERATOR_BAR, runGenerator } from "./generator.ts";

const specs = loadSpecs();

/** Runs gold cases, by default the first, an A1 one, against a model that always gives `reply`. */
async function run(reply: Record<string, string> | undefined, sample: number | undefined = 1, learnerAtEnd?: boolean) {
  const calls: Array<{ input: GeneratorInput; turn: number; accept: (o: Record<string, unknown>) => boolean }> = [];
  const client = {
    chatJson: async (
      messages: Array<{ content: string }>,
      _maxTokens: number,
      accept: (o: Record<string, unknown>) => boolean,
      turn: number,
    ) => {
      calls.push({ input: JSON.parse(messages[1]!.content) as GeneratorInput, turn, accept });
      return reply;
    },
  } as unknown as RateLimitedClient;
  const result = await runGenerator({ client, prompt: loadPrompt("generator"), specs, sample, learnerAtEnd, log: () => {} });
  return { result, calls };
}

describe("the Generator eval", () => {
  it("asks as the app does: its length and text type, one grammar point, the theme in German", async () => {
    // A sample of 0 is every gold case: run() would take undefined for the default of 1.
    const { calls } = await run(undefined, 0);
    expect(calls[0]!.input).toMatchObject({
      words: 50,
      textType: "description",
      allowedWordsAre: "every word the learner knows",
    });

    expect(calls).toHaveLength(100);
    for (const { input } of calls) {
      const spec = specs.get(input.sublevel)!;
      expect(input.grammar).toHaveLength(1);
      expect(spec.grammar.map((g) => g.id)).toContain(input.grammar[0]!.id);
      // Never a gold slug: the app only ever sends a title of the sublevel.
      expect(spec.themes.map((t) => t.title.de)).toContain(input.theme);
    }
  });

  it("keeps a case's own theme when its sublevel has it", async () => {
    // Without a usable answer there is one request a case, in the order of the bank.
    const { calls } = await run(undefined, 0);
    let own = 0;
    gold.texts().forEach((text, i) => {
      const { sublevel, theme } = calls[i]!.input;
      const title = specs.get(sublevel)!.themes.find((candidate) => candidate.id === text.theme)?.title.de;
      if (title === undefined) return;
      own++;
      expect(theme, text.id).toBe(title);
    });
    expect(own).toBeGreaterThan(10);
  });

  it("gives up after one unusable answer, as the app does", async () => {
    const { result, calls } = await run(undefined);
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ score: 0, invalid: 1 });
  });

  it("tries 3 times and fails a text more than twice as long as asked", async () => {
    const { result, calls } = await run({ title: "Ich", text: "ich ".repeat(101) });
    expect(calls.map((call) => call.turn)).toEqual([0, 1, 2]);
    expect(result).toMatchObject({ score: 0, invalid: 0 });
  });

  it("passes a text the app would show: cleaned, and with a listed name", async () => {
    // The zero-width space goes when the text is cleaned, as the app cleans it.
    const { result, calls } = await run({ title: "Berlin", text: "I\u200Bch bin in Berlin. ".repeat(8) });
    expect(calls).toHaveLength(1);
    expect(result.score).toBe(1);
  });

  it("accepts a reply only with a title and a text, as the app does", async () => {
    const { accept } = (await run(undefined)).calls[0]!;
    expect(accept({ title: "T", text: "x" })).toBe(true);
    expect(accept({ text: "x" })).toBe(false);
    expect(accept({ title: "T", text: " " })).toBe(false);
    // Nothing left once it is cleaned.
    expect(accept({ title: "\u200B", text: "x" })).toBe(false);
  });
});

describe("the learner", () => {
  it("is on the first day of the sublevel: at A1.1, the closed-class words and 10 new ones", async () => {
    const { result, calls } = await run(undefined);
    const listed = calls[0]!.input.allowedWords;

    expect(listed).toHaveLength(56);
    expect(listed).toEqual(expect.arrayContaining(["haben", "sein", "und"]));
    expect(listed).not.toContain("Familie");
    expect(result.learnerAtEnd).toBeUndefined();
  });

  it("can be the one at the end of the sublevel, and the result says so", async () => {
    const { result, calls } = await run(undefined, 1, true);

    expect(calls[0]!.input.allowedWords).toContain("Familie");
    expect(result.learnerAtEnd).toBe(true);
  });

  it("at the end never admits a model, and is marked on the scoreboard", () => {
    const summary: Summary = {
      role: "generator",
      model: "m",
      promptVersion: "9.0.0",
      date: "2026-01-15",
      sample: null,
      learnerAtEnd: true,
      metric: "texts",
      score: 1,
      bar: 0.9,
      pass: true,
      items: 100,
      invalid: 0,
      extra: {},
      failures: [],
    };
    const serving = (s: Summary) => servingModel([s], "generator", "9.0.0", ["m"]);

    expect(serving(summary)).toBeUndefined();
    expect(serving({ ...summary, learnerAtEnd: undefined })).toBe("m");
    const board = renderScoreboard([summary], { generator: "9.0.0" }, ["m"]);
    expect(board).toContain("| full, learner at the end |");
    expect(board).toContain("| for information |");
    expect(board).toContain("**none passes: role blocked**");
  });
});

describe("the score after one repair", () => {
  const good = { title: "Ich", text: "Ich bin in Berlin. ".repeat(16) };
  const bad = { title: "Ich", text: "ich" };

  it.each([
    ["the first try", [good], "100.0%"],
    ["the second try", [bad, good], "100.0%"],
    ["the third try", [bad, bad, good], "0.0%"],
  ])("counts a case passed on %s as %s, and admits by all tries", async (_, replies, share) => {
    let turn = 0;
    const client = { chatJson: async () => replies[turn++] } as unknown as RateLimitedClient;
    const result = await runGenerator({ client, prompt: loadPrompt("generator"), specs, sample: 1, log: () => {} });

    expect(result).toMatchObject({ score: 1, pass: true, extra: { "after one repair, for information": share } });
  });
});

describe("a request the provider refuses as too large", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });

  /** One case on the real client, against these responses in turn. */
  async function runAgainst(...responses: Response[]) {
    const fetch = vi.fn(async () => responses.shift() ?? answer(500, "not expected"));
    vi.stubGlobal("fetch", fetch);
    const cache = mkdtempSync(path.join(tmpdir(), "weg-evals-"));
    const model = { id: "m", provider: "p", baseUrl: "https://x.invalid", free: true, tokensPerMinute: 1e12 };
    try {
      const client = new RateLimitedClient(model, "not-a-key", cache);
      const result = await runGenerator({ client, prompt: loadPrompt("generator"), specs, sample: 1, log: () => {} });
      return { result, fetch };
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  }

  const tooLarge = () => answer(413, "Request too large on tokens per minute (TPM): Limit 8000, Requested 8100");

  it("fails that case with its reason and lets the run finish", async () => {
    const { result, fetch } = await runAgainst(tooLarge());

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ score: 0, invalid: 0, extra: { "request too large": "1" } });
    expect(result.failures[0]).toContain("request too large");
    expect(result.records).toMatchObject([{ pass: false, failed: "request too large" }]);
  });

  it("keeps the drafts it had when a repair is the request refused", async () => {
    const draft = { choices: [{ message: { content: JSON.stringify({ title: "Ich", text: "ich" }) } }] };
    const { result } = await runAgainst(new Response(JSON.stringify(draft)), tooLarge());

    expect(result.records).toMatchObject([{ failed: "request too large", tries: [{ text: "ich" }] }]);
  });

  it.each([413, 429])("still stops the run at the daily cap (HTTP %i)", async (status) => {
    await expect(runAgainst(answer(status, "Limit 200000 tokens per day (TPD)"))).rejects.toThrow("daily limit");
  });

  it("still stops the run on any other error", async () => {
    await expect(runAgainst(answer(401, "no"))).rejects.toThrow("no");
  });
});

describe("the command line", () => {
  const roles = ["coach", "generator"];
  const options = (line: string) => runOptions(line.split(" "), roles);

  it.each(["--learner-at-end", "--learner-at-end --role coach", "--learner-at-end --role generator,coach"])(
    "refuses %s",
    (line) => expect(() => options(line)).toThrow("--role generator only"),
  );

  it("takes the learner at the end with the Generator alone, and roles without it", () => {
    expect(options("--role generator --learner-at-end --sample 30")).toMatchObject({ learnerAtEnd: true, sample: 30 });
    expect(options("--role coach,generator")).toMatchObject({ learnerAtEnd: false, roles: ["coach", "generator"] });
  });

  it.each([
    [{}, "g__a-b__v1.2.0.json"],
    [{ sample: 30 }, "samples/g__a-b__v1.2.0__n30.json"],
    [{ learnerAtEnd: true }, "samples/g__a-b__v1.2.0__end.json"],
    [{ sample: 30, learnerAtEnd: true }, "samples/g__a-b__v1.2.0__n30__end.json"],
  ])("writes a run of %o to %s", (change, file) => {
    const run = { role: "g", model: "a/b", promptVersion: "1.2.0", learnerAtEnd: false, ...change };
    expect(resultsFile("results", run)).toBe(path.join("results", file));
  });
});

describe("the model that serves a role", () => {
  const run: Summary = {
    role: "generator",
    model: "m",
    promptVersion: "1.2.0",
    date: "2026-01-15",
    sample: null,
    metric: "texts",
    score: 1,
    bar: 0.9,
    pass: true,
    items: 100,
    invalid: 0,
    extra: {},
    failures: [],
  };

  it.each([
    ["a full passing run of the current prompt", {}, "m"],
    ["a sample", { sample: 30 }, undefined],
    ["a run of an older prompt", { promptVersion: "1.1.0" }, undefined],
    ["a failed run", { pass: false }, undefined],
    ["a run of another role", { role: "coach" }, undefined],
    ["a model that is not listed", { model: "x" }, undefined],
  ])("after %s is %s", (_, change, serves) => {
    expect(servingModel([{ ...run, ...change }], "generator", "1.2.0", ["m"])).toBe(serves);
  });
});

describe("the bar", () => {
  it.each([
    [9, true],
    [8, false],
  ])("is 90 percent: %i of 10 cases passing is a pass or not (%s)", async (passing, pass) => {
    // Passes every case but the first few it is asked about, which stay refused on every try.
    const refused = new Set<string>();
    const client = {
      chatJson: async (messages: Array<{ content: string }>) => {
        const { sublevel, theme, grammar } = JSON.parse(messages[1]!.content) as GeneratorInput;
        const key = JSON.stringify([sublevel, theme, grammar]);
        if (!refused.has(key) && refused.size < 10 - passing) refused.add(key);
        return { title: "Ich", text: refused.has(key) ? "ich" : "Ich bin in Berlin. ".repeat(16) };
      },
    } as unknown as RateLimitedClient;
    const result = await runGenerator({ client, prompt: loadPrompt("generator"), specs, sample: 10, log: () => {} });

    expect(GENERATOR_BAR).toBe(0.9);
    expect(result).toMatchObject({ bar: 0.9, score: passing / 10, pass });
  });
});

describe("a sample", () => {
  it("is the same cases every time, from every level, asked exactly as in a full run", async () => {
    const firstRequests = async (sample: number) =>
      (await run(undefined, sample)).calls.map((call) => JSON.stringify(call.input)).sort();
    const [full, part, again] = [await firstRequests(0), await firstRequests(30), await firstRequests(30)];

    expect(part).toHaveLength(30);
    expect(again).toEqual(part);
    expect(full).toEqual(expect.arrayContaining(part));
    const levels = new Set(part.map((request) => (JSON.parse(request) as GeneratorInput).sublevel.slice(0, 2)));
    expect([...levels].sort()).toEqual(["A1", "A2", "B1", "B2", "C1"]);
  });
});

describe("the eval's reply cache", () => {
  afterEach(() => vi.unstubAllGlobals());

  // An unusable reply is asked for once more, so each turn takes two places in the cache.
  it("shares no cached reply between the second attempt of a turn and the next turn", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] })));
    vi.stubGlobal("fetch", fetch);
    const cache = mkdtempSync(path.join(tmpdir(), "weg-evals-"));
    const model = { id: "m", provider: "p", baseUrl: "https://x.invalid", free: true, tokensPerMinute: 1e12 };
    const client = new RateLimitedClient(model, "not-a-key", cache);
    try {
      for (const turn of [0, 1]) await client.chatJson([{ role: "user", content: "x" }], 10, () => false, turn);
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });

  it("answers the same request again only for the same turn", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] })));
    vi.stubGlobal("fetch", fetch);
    const cache = mkdtempSync(path.join(tmpdir(), "weg-evals-"));
    const model = { id: "m", provider: "p", baseUrl: "https://x.invalid", free: true, tokensPerMinute: 1e12 };
    const client = new RateLimitedClient(model, "not-a-key", cache);
    const ask = (turn: number) => client.chatJson([{ role: "user", content: "x" }], 10, () => true, turn);
    try {
      await ask(0);
      await ask(0);
      expect(fetch).toHaveBeenCalledTimes(1);
      await ask(1);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitedClient, type ModelConfig } from "../../../evals/lib/client";
import { loadPrompt as evalPrompt, loadSpecs } from "../../../evals/lib/data";
import { runCoach } from "../../../evals/roles/coach";
import { runExaminer } from "../../../evals/roles/examiner";
import { runGenerator } from "../../../evals/roles/generator";
import { runPartner } from "../../../evals/roles/partner";
import type { AiCall } from "../../ports/ai-call-log";
import type { Role, RoleInputs, RoleOutputs } from "../../ports/ai-gateway";
import allowedModels from "./allowed-models.json";
import { createAiGateway, InvalidOutput, RoleBlocked, type AllowedModels } from "./gateway";

const root = path.resolve(import.meta.dirname, "../../..");
const ROLES: Role[] = ["partner", "coach", "generator", "examiner"];

const inputs: RoleInputs = {
  partner: {
    card: {
      sublevel: "A1.1",
      register: "Sie",
      partnerRole: "Verkäuferin",
      learnerRole: "Kunde",
      situation: "In a bakery.",
      partnerFacts: ["Ein Brot kostet drei Euro."],
      targetGrammar: ["g-x"],
      maxWordsPerTurn: 10,
      knownWords: ["Brot"],
    },
    history: [],
  },
  coach: { level: "A2", sublevel: "A2.2", l1: "es", lang: "en", text: "Ich habe 24 Jahre." },
  generator: {
    sublevel: "A2.2",
    textType: "email",
    theme: "Wohnen",
    grammar: [{ id: "g-x", title: "weil" }],
    words: 80,
    allowedWordsAre: "every word the learner knows",
    allowedWords: ["Zimmer"],
  },
  examiner: {
    sublevel: "A2.2",
    skill: "writing",
    task: { format: "email", instructions: "Schreiben Sie." },
    rubric: {
      bands: [
        { band: 1, label: "not yet", passing: false },
        { band: 2, label: "met", passing: true },
      ],
      criteria: [
        { id: "grammar", weight: 0.5, descriptors: [{ band: 2, descriptor: "Few errors." }] },
        { id: "task", weight: 0.5, descriptors: [{ band: 2, descriptor: "All points." }] },
      ],
    },
    response: "Hallo!",
  },
};

const coachError = { wrong: "habe", right: "bin", tag: "lexical", hint: "Which verb?", rule: "Use sein." };
const scores = [
  { id: "grammar", band: 2, reason: "Few errors." },
  { id: "task", band: 1, reason: "A point is missing." },
];

const replies: RoleOutputs = {
  partner: { say: "Guten Tag!" },
  coach: { errors: [{ ...coachError, tag: "lexical" }] },
  generator: { title: "Das Zimmer", text: "Das Zimmer ist schön." },
  examiner: { criteria: scores, confidence: "low", lowConfidenceReason: "Very short." },
};

/** What `ai_request` answers when the provider's model wrote `content`. */
const reply = (content: unknown) => ({
  status: 200,
  body: JSON.stringify({
    choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }],
    usage: { prompt_tokens: 120, completion_tokens: 30 },
  }),
});

/** A gateway whose Rust command answers in turn; an answer marked `rejects` is a Rust error. */
function setUp(answers: Array<{ status: number; body: string } | { rejects: unknown }>, allowed?: AllowedModels) {
  const calls: AiCall[] = [];
  let i = 0;
  type Invoke = (command: string, args: { body: string }) => Promise<{ status: number; body: string }>;
  const invoke = vi.fn<Invoke>(async () => {
    const answer = answers[Math.min(i++, answers.length - 1)]!;
    if ("rejects" in answer) throw answer.rejects;
    return answer;
  });
  const callLog = {
    add: vi.fn(async (call: AiCall) => void calls.push(call)),
    list: async () => calls,
  };
  let ms = Date.parse("2026-12-23T10:00:00.000Z");
  const settings = { get: vi.fn<(key: string) => Promise<boolean | undefined>>(async () => undefined) };
  const gateway = createAiGateway({
    callLog,
    settings: settings as never,
    invoke: invoke as never,
    clock: {
      now: () => new Date((ms += 250)),
      localDay: (at = new Date(ms)) => ({ key: new Date(at.getTime() + 3600_000).toISOString().slice(0, 10), utcOffsetMinutes: 60 }),
    },
    allowed,
  });
  const sent = (n = 0) => JSON.parse(invoke.mock.calls[n]![1].body) as Record<string, unknown>;
  return { gateway, invoke, callLog, calls, sent, settings };
}

// The only way out is the Rust command: anything that touches the network fails the test.
const network = vi.fn(async () => {
  throw new Error("the network was called");
});
beforeEach(() => {
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  expect(network).not.toHaveBeenCalled();
  network.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("package.json", () => {
  const json = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8")) as { engines: { node: string } };
  const floor = (range: string) => /\d+\.\d+\.\d+/.exec(range)![0];

  it.each(["openai", "vitest"])("asks for a Node that %s runs on", (name) => {
    const ours = floor(json("package.json").engines.node);
    const needed = floor(json(`node_modules/${name}/package.json`).engines.node);
    expect(ours.localeCompare(needed, "en", { numeric: true })).toBeGreaterThanOrEqual(0);
  });
});

describe("a call", () => {
  it.each(ROLES)("returns the checked %s answer with its model and prompt version", async (role) => {
    const { gateway, invoke, sent } = setUp([reply(replies[role])]);
    const [admitted] = allowedModels[role].models;
    await expect(gateway.complete(role, inputs[role])).resolves.toEqual({
      output: replies[role],
      model: admitted!.model,
      promptVersion: evalPrompt(role).version,
    });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("ai_request", { body: expect.any(String) });
    expect(sent().model).toBe(admitted!.model);
  });

  it("hands Rust a body with no key and no provider address", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-must-not-travel");
    vi.stubEnv("OPENAI_BASE_URL", "https://elsewhere.example/v1");
    const { gateway, invoke } = setUp([reply(replies.coach)]);
    await gateway.complete("coach", inputs.coach);
    expect(Object.keys(invoke.mock.calls[0]![1])).toEqual(["body"]);
    expect(invoke.mock.calls[0]![1].body).not.toMatch(/sk-must|https?:|authorization/i);
  });

  it("writes nothing to the console, even when the client's debug log is asked for", async () => {
    vi.stubEnv("OPENAI_LOG", "debug");
    const spies = (["debug", "info", "log", "warn", "error"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    await setUp([reply(replies.coach)]).gateway.complete("coach", inputs.coach);
    await expect(setUp([{ rejects: { kind: "http" } }]).gateway.complete("coach", inputs.coach)).rejects.toThrow();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("admitted models", () => {
  const withEntry = (role: Role, change: Partial<AllowedModels[Role]>): AllowedModels => ({
    ...allowedModels,
    [role]: { ...allowedModels[role], ...change },
  });

  it.each([
    ["no model has passed", { models: [] }],
    ["the models passed another prompt version", { promptVersion: "0.9.0" }],
  ])("refuses a role when %s, without a call", async (_name, change) => {
    const { gateway, invoke, calls } = setUp([reply(replies.coach)], withEntry("coach", change));
    const failure = gateway.complete("coach", inputs.coach);
    await expect(failure).rejects.toBeInstanceOf(RoleBlocked);
    await expect(failure).rejects.toMatchObject({ kind: "role-blocked" });
    expect(invoke).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  /** A repository with two models and whatever results a test gives it. */
  function generate(runs: object[]): AllowedModels {
    const dir = mkdtempSync(path.join(tmpdir(), "weg-allowed-"));
    try {
      const write = (file: string, content: string) => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), content);
      };
      for (const role of ROLES) write(`prompts/${role}.md`, "---\r\nrole: x\r\nversion: 1.1.0\r\n---\r\nPrompt\r\n");
      write("evals/models.json", JSON.stringify({ models: [{ id: "cheap" }, { id: "dear", params: { effort: "low" } }] }));
      write("evals/results/samples/s.json", JSON.stringify(run({ model: "cheap", sample: 30 })));
      runs.forEach((r, i) => write(`evals/results/${i}.json`, JSON.stringify(r)));
      return script([dir]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const script = (args: string[]) =>
    JSON.parse(
      execFileSync(process.execPath, [path.join(root, "scripts/allowed-models.mjs"), ...args, "--print"], {
        encoding: "utf8",
      }),
    ) as AllowedModels;
  const run = (change: object) => ({
    role: "coach",
    model: "cheap",
    promptVersion: "1.1.0",
    sample: null,
    pass: true,
    ...change,
  });

  it("admits only a full passing run of the current prompt version, cheapest first", () => {
    const allowed = generate([run({ model: "dear" }), run({})]);
    expect(allowed.coach).toEqual({
      promptVersion: "1.1.0",
      models: [
        { model: "cheap", params: {} },
        { model: "dear", params: { effort: "low" } },
      ],
    });
    expect(allowed.partner.models).toEqual([]);
  });

  it.each([
    ["a failed run", { pass: false }],
    ["a sample run", { sample: 30 }],
    ["another prompt version", { promptVersion: "1.0.0" }],
    ["a model that is not listed", { model: "unknown" }],
  ])("does not admit %s", (_name, change) => {
    expect(generate([run(change)]).coach.models).toEqual([]);
  });

  it("is what scripts/allowed-models.mjs makes of the results in this repository", () => {
    expect(allowedModels).toEqual(script([]));
  });

  it("serves each role with the model and version the scoreboard names", () => {
    const board = readFileSync(path.join(root, "evals/scoreboard.md"), "utf8");
    const table = board.split("## Who serves each role")[1]!.split("## Runs")[0]!;
    for (const role of ROLES) {
      const [, version, model] = new RegExp(`\\| ${role} \\| (\\S+) \\| (\\S+) \\|`).exec(table)!;
      expect([allowedModels[role].promptVersion, allowedModels[role].models[0]?.model]).toEqual([version, model]);
    }
  });
});

describe("the request is the one the evals measured", () => {
  const { models } = JSON.parse(readFileSync(path.join(root, "evals/models.json"), "utf8")) as {
    models: ModelConfig[];
  };
  const runners = { partner: runPartner, coach: runCoach, generator: runGenerator, examiner: runExaminer };
  type Body = { messages: Array<{ role: string; content: string }> };

  /** The request bodies the eval of a role sends for a few items, on the model that serves the role. */
  async function evalBodies(role: Role): Promise<Body[]> {
    const model = models.find((m) => m.id === allowedModels[role].models[0]!.model)!;
    const cache = mkdtempSync(path.join(tmpdir(), "weg-evals-"));
    const bodies: Body[] = [];
    // A reply each role accepts, with words no learner knows so that the generator asks for a repair.
    const content = JSON.stringify({
      say: "Ja.",
      errors: [],
      title: "T",
      text: "Die Quantenchromodynamik fasziniert.",
      criteria: [],
    });
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as Body);
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    try {
      await runners[role]({
        // No token limit, so that a test never waits for one.
        client: new RateLimitedClient({ ...model, tokensPerMinute: 1e12 }, "not-a-key", cache),
        prompt: evalPrompt(role),
        specs: loadSpecs(),
        // Several for the examiner: only speaking tasks have a scenario.
        sample: role === "examiner" ? 8 : 1,
        log: () => {},
      });
    } finally {
      rmSync(cache, { recursive: true, force: true });
      vi.stubGlobal("fetch", network);
    }
    return bodies;
  }

  /** The gateway input that stands for an eval request. */
  function inputOf(role: Role, { messages }: Body): RoleInputs[Role] {
    if (role !== "partner") {
      const sent = JSON.parse(messages[1]!.content) as Record<string, unknown>;
      return { ...sent, sublevel: sent.sublevel ?? "A1.1" } as RoleInputs[Role];
    }
    const card = /^Scenario card: (.*)\nStart the conversation\.$/s.exec(messages[1]!.content)![1]!;
    const history = messages.slice(2).map((m) =>
      m.role === "assistant"
        ? { speaker: "partner" as const, text: (JSON.parse(m.content) as { say: string }).say }
        : { speaker: "learner" as const, text: m.content },
    );
    return { card: JSON.parse(card) as RoleInputs["partner"]["card"], history };
  }

  // Longer than usual: the evals read the gold bank, the curriculum and the lemma tables.
  it.each(ROLES)("%s", { timeout: 30_000 }, async (role) => {
    const bodies = await evalBodies(role);
    // The generator's second request is its repair; the partner's last one has the longest history.
    expect(bodies.length).toBeGreaterThan(role === "coach" || role === "examiner" ? 0 : 1);
    if (role === "examiner") expect(JSON.stringify(bodies)).toContain("scenario");
    for (const body of bodies) {
      const { gateway, sent } = setUp([reply(replies[role])]);
      // The examiner's eval sends a real rubric, which the canned answer does not fit.
      await gateway.complete(role, inputOf(role, body)).catch((e) => expect(e).toBeInstanceOf(InvalidOutput));
      expect(sent()).toEqual(body);
    }
  });

  it("keeps its own field order, whatever order the caller used", async () => {
    const { gateway, sent } = setUp([reply(replies.coach)]);
    const { level, l1, lang, text } = inputs.coach;
    await gateway.complete("coach", { text, lang, l1, level, sublevel: "A2.2" });
    expect((sent().messages as Body["messages"])[1]!.content).toBe(JSON.stringify({ level, l1, lang, text }));
  });
});

describe("output", () => {
  const bad: Array<[Role, string, unknown]> = [
    ["partner", "text that is not JSON", "Guten Tag!"],
    ["partner", "a list", "[1]"],
    ["partner", "an empty turn", { say: " \u200B " }],
    ["coach", "no errors list", {}],
    ["coach", "an unknown tag", { errors: [{ ...coachError, tag: "style" }] }],
    ["coach", "an error without a place", { errors: [{ ...coachError, wrong: "" }] }],
    ["coach", "an error without a hint", { errors: [{ ...coachError, hint: undefined }] }],
    ["coach", "an error without a rule", { errors: [{ ...coachError, rule: "" }] }],
    ["coach", "a correction that is not text", { errors: [{ ...coachError, right: 1 }] }],
    ["generator", "no title", { text: "Hallo." }],
    ["generator", "no text", { title: "Hallo", text: "" }],
    ["examiner", "a missing criterion", { ...replies.examiner, criteria: [scores[0]] }],
    ["examiner", "a criterion scored twice", { ...replies.examiner, criteria: [...scores, scores[0]] }],
    ["examiner", "a band the rubric lacks", { ...replies.examiner, criteria: [scores[0], { ...scores[1], band: 3 }] }],
    ["examiner", "a score without a reason", { ...replies.examiner, criteria: [scores[0], { ...scores[1], reason: "" }] }],
    ["examiner", "no confidence", { ...replies.examiner, confidence: "medium" }],
  ];

  it.each(bad)("of the %s with %s is asked for once more, then refused", async (role, _name, content) => {
    const { gateway, invoke, calls } = setUp([reply(content)]);
    const failure = gateway.complete(role, inputs[role]);
    await expect(failure).rejects.toBeInstanceOf(InvalidOutput);
    await expect(failure).rejects.toMatchObject({ kind: "invalid-output" });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(2);
  });

  it.each([
    ["the model's answer is invalid", reply("nonsense")],
    ["the provider's body is not JSON", { status: 200, body: "<html>" }],
    ["the provider's body has no choices", { status: 200, body: "{}" }],
  ])("is returned from the second try when %s the first time", async (_name, first) => {
    const { gateway, invoke } = setUp([first, reply(replies.partner)]);
    await expect(gateway.complete("partner", inputs.partner)).resolves.toMatchObject({ output: replies.partner });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("is read out of the text around the JSON, as the evals read it", async () => {
    const { gateway } = setUp([reply(`Sure:\n\`\`\`json\n${JSON.stringify(replies.partner)}\n\`\`\``)]);
    await expect(gateway.complete("partner", inputs.partner)).resolves.toMatchObject({ output: replies.partner });
  });

  // Markup stays as the letters it is made of; invisible characters are removed.
  const dirty = (value: string) => `<script>\u202E${value}\u200B\u0000</script>`;
  const clean = (value: string) => `<script>${value}</script>`;
  const map = <R extends Role>(f: (s: string) => string): Record<R, unknown> =>
    ({
      partner: { say: f("say"), extra: f("x") },
      coach: { errors: [{ wrong: f("w"), right: f("r"), tag: "case", hint: f("h"), rule: f("u"), extra: f("x") }] },
      generator: { title: f("t"), text: f("body") },
      examiner: {
        criteria: [
          { id: "grammar", band: 2, reason: f("a") },
          { id: "task", band: 2, reason: f("b") },
        ],
        confidence: "low",
        lowConfidenceReason: f("why"),
      },
    }) as Record<R, unknown>;

  it.each(ROLES)("of the %s is sanitised in every string and keeps no unknown field", async (role) => {
    const { gateway } = setUp([reply(map(dirty)[role])]);
    const expected = map(clean)[role] as Record<string, unknown>;
    delete expected.extra;
    for (const e of (expected.errors ?? []) as Array<Record<string, unknown>>) delete e.extra;
    const { output } = await gateway.complete(role, inputs[role]);
    expect(output).toStrictEqual(expected);
  });

  it("has at most three corrections", async () => {
    const errors = ["a", "b", "c", "d"].map((wrong) => ({ ...coachError, wrong }));
    const { gateway } = setUp([reply({ errors })]);
    const { output } = await gateway.complete("coach", inputs.coach);
    expect(output.errors.map((e) => e.wrong)).toEqual(["a", "b", "c"]);
  });

  it("may be a correction that leaves words out", async () => {
    const { gateway } = setUp([reply({ errors: [{ ...coachError, right: "" }] })]);
    await expect(gateway.complete("coach", inputs.coach)).resolves.toMatchObject({ output: { errors: [{ right: "" }] } });
  });
});

describe("failures of the Rust command", () => {
  // The partner has one admitted model, so there is nothing to move on to. A failure the provider
  // may have charged for is counted at the most it can have cost.
  it.each([
    [{ kind: "rate_limited" }, "rate-limited", false],
    [{ kind: "http", status: 500 }, "http", true],
    [{ kind: "http", status: 401 }, "http", false],
    [{ kind: "network" }, "network", true],
    ["command not allowed", "network", true],
  ])("%j is reported as %s after one call, which is logged", async (rejects, kind, charged) => {
    const { gateway, invoke, calls } = setUp([{ rejects }]);
    await expect(gateway.complete("partner", inputs.partner)).rejects.toMatchObject({ kind });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.completionTokens).toBe(charged ? 1200 : 0);
    expect(calls[0]!.promptTokens > 0).toBe(charged);
  });

  it("without a key is reported and not logged, since nothing was sent", async () => {
    const { gateway, invoke, calls } = setUp([{ rejects: { kind: "no_key" } }]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "no-key" });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });
});

describe("a wrong key and an outage", () => {
  it.each([401, 403, 500, 503])("are told apart by the status %i", async (status) => {
    const { gateway } = setUp([{ rejects: { kind: "http", status } }]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "http", status });
  });

  it("has no status for a failure that is not the provider's answer", async () => {
    const { gateway } = setUp([{ rejects: { kind: "network" } }]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toHaveProperty("status", undefined);
  });
});

describe("a reply Rust holds back", () => {
  const broken = { rejects: { kind: "invalid_json" } };

  it("because the model wrote invalid JSON is asked for once more", async () => {
    const { gateway, invoke, calls, sent } = setUp([broken, reply(replies.coach)]);
    await expect(gateway.complete("coach", inputs.coach)).resolves.toMatchObject({ output: replies.coach });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(sent(1)).toEqual(sent(0));
    expect(calls).toHaveLength(2);
  });

  it("twice for that is refused as unusable output", async () => {
    const { gateway, invoke } = setUp([broken]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toBeInstanceOf(InvalidOutput);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("because it is too large is refused without asking again", async () => {
    const { gateway, invoke, calls } = setUp([{ rejects: { kind: "too_large" } }, reply(replies.coach)]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "invalid-output" });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });
});

describe("offline mode", () => {
  it.each(ROLES)("sends nothing for the %s", async (role) => {
    const { gateway, invoke, calls, settings } = setUp([reply(replies[role])]);
    settings.get.mockResolvedValue(true);
    await expect(gateway.complete(role, inputs[role])).rejects.toMatchObject({ kind: "offline" });
    expect(settings.get).toHaveBeenCalledWith("offlineMode");
    expect(invoke).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("switched on during a call stops the second try", async () => {
    const { gateway, invoke, settings } = setUp([reply("nonsense")]);
    settings.get.mockResolvedValueOnce(false).mockResolvedValue(true);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "offline" });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("that cannot be read sends nothing", async () => {
    const { gateway, invoke, settings } = setUp([reply(replies.coach)]);
    settings.get.mockRejectedValue(new Error("database is locked"));
    await expect(gateway.complete("coach", inputs.coach)).rejects.toThrow("database is locked");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("switched off lets the call through", async () => {
    const { gateway, settings } = setUp([reply(replies.coach)]);
    settings.get.mockResolvedValue(false);
    await expect(gateway.complete("coach", inputs.coach)).resolves.toMatchObject({ output: replies.coach });
  });
});

describe("abort", () => {
  it("while the settings are read sends nothing and logs nothing", async () => {
    const { gateway, invoke, calls, settings } = setUp([reply(replies.coach)]);
    const controller = new AbortController();
    settings.get.mockImplementation(async () => {
      controller.abort();
      return false;
    });
    const failure = gateway.complete("coach", inputs.coach, { signal: controller.signal });
    await expect(failure).rejects.toMatchObject({ name: "AbortError" });
    expect(invoke).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each([
    ["an answer", reply(replies.coach)],
    ["a failure", { rejects: { kind: "http", status: 500 } }],
    ["broken JSON", { rejects: { kind: "invalid_json" } }],
  ])("while %s is being logged rejects", async (_name, answer) => {
    const { gateway, invoke, callLog } = setUp([answer, reply(replies.coach)]);
    const controller = new AbortController();
    callLog.add.mockImplementation(async () => {
      controller.abort();
      return undefined;
    });
    const failure = gateway.complete("coach", inputs.coach, { signal: controller.signal });
    await expect(failure).rejects.toMatchObject({ name: "AbortError" });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("before the call makes none", async () => {
    const { gateway, invoke, calls } = setUp([reply(replies.coach)]);
    const failure = gateway.complete("coach", inputs.coach, { signal: AbortSignal.abort() });
    await expect(failure).rejects.toMatchObject({ name: "AbortError" });
    expect(invoke).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("during the call stops the waiting and logs the call that was sent", async () => {
    const { gateway, invoke, calls } = setUp([reply(replies.coach)]);
    invoke.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const failure = gateway.complete("coach", inputs.coach, { signal: controller.signal });
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    controller.abort();
    await expect(failure).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(1);
  });
});

describe("call log", () => {
  it("has one row per call with role, model, prompt version, tokens and latency, and no bodies", async () => {
    const { gateway, calls } = setUp([reply("nonsense"), reply(replies.coach)]);
    await gateway.complete("coach", inputs.coach);
    const row = {
      role: "coach",
      model: allowedModels.coach.models[0]!.model,
      promptVersion: allowedModels.coach.promptVersion,
      promptTokens: 120,
      completionTokens: 30,
      latencyMs: 250,
    };
    expect(calls).toStrictEqual([
      { at: "2026-12-23T10:00:00.250Z", ...row },
      { at: "2026-12-23T10:00:00.750Z", ...row },
    ]);
  });

  it("that cannot be written does not lose the answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { gateway, callLog } = setUp([reply(replies.coach)]);
    callLog.add.mockRejectedValue(new Error("disk full"));
    await expect(gateway.complete("coach", inputs.coach)).resolves.toMatchObject({ output: replies.coach });
    // Exactly this: anything more could carry the learner's text into the console.
    expect(warn).toHaveBeenCalledExactlyOnceWith("The AI call could not be written to the log");
  });
});

describe("fallback", () => {
  const [first, second] = allowedModels.coach.models.map((m) => m.model);
  const limited = { rejects: { kind: "rate_limited" } };

  it.each([
    limited,
    { rejects: { kind: "network" } },
    { rejects: { kind: "http", status: 503 } },
  ])("moves to the next admitted model after %j", async (failure) => {
    const { gateway, invoke, sent } = setUp([failure, reply(replies.coach)]);
    await expect(gateway.complete("coach", inputs.coach)).resolves.toMatchObject({ model: second });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect([sent(0).model, sent(1).model]).toEqual([first, second]);
    expect(sent(1).reasoning_effort).toBe("low");
  });

  it.each([400, 401, 403, 404, 422])("stays with the model after a %d", async (status) => {
    const { gateway, invoke } = setUp([{ rejects: { kind: "http", status } }, reply(replies.coach)]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "http", status });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("reports the failure when every admitted model is out", async () => {
    const { gateway, invoke } = setUp([limited, { rejects: { kind: "network" } }]);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "network" });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("never sends more than four requests", async () => {
    const models = ["a", "b", "c", "d", "e"].map((model) => ({ model, params: {} }));
    const allowed = { ...allowedModels, coach: { ...allowedModels.coach, models } };
    const { gateway, invoke } = setUp([limited], allowed);
    await expect(gateway.complete("coach", inputs.coach)).rejects.toMatchObject({ kind: "rate-limited" });
    expect(invoke).toHaveBeenCalledTimes(4);
  });
});

describe("the daily cap", () => {
  const spent = (model: string, promptTokens: number, at = "2026-12-23T09:00:00.000Z"): AiCall => ({
    at,
    role: "coach",
    model,
    promptVersion: "1.1.0",
    promptTokens,
    completionTokens: 0,
    latencyMs: 1,
  });

  it.each([
    ["the token cap, for a model without a price", spent("unpriced", 99_000)],
    // 0.088 USD, and one more partner answer can cost 0.0048.
    ["the cost cap", { ...spent("qwen/qwen3.8-27b", 0), completionTokens: 22_000 }],
    // 00:30 on the 23rd where the learner is.
    ["the learner's day", spent("unpriced", 100_000, "2026-12-22T23:30:00.000Z")],
  ])("refuses at %s, without a call", async (_name, row) => {
    const { gateway, invoke, calls } = setUp([reply(replies.partner)]);
    calls.push(row);
    await expect(gateway.complete("partner", inputs.partner)).rejects.toMatchObject({ kind: "budget-exceeded" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    ["yesterday's use", spent("unpriced", 100_000, "2026-12-22T22:30:00.000Z")],
    ["use under both caps", spent("qwen/qwen3.8-27b", 50_000)],
  ])("lets a call through after %s", async (_name, row) => {
    const { gateway, calls } = setUp([reply(replies.partner)]);
    calls.push(row);
    await expect(gateway.complete("partner", inputs.partner)).resolves.toMatchObject({ output: replies.partner });
  });

  it("counts an estimate when the provider gives no token numbers", async () => {
    const body = JSON.stringify({ choices: [{ message: { content: JSON.stringify(replies.partner) } }] });
    const { gateway, calls } = setUp([{ status: 200, body }]);
    await gateway.complete("partner", inputs.partner);
    expect(calls[0]!.completionTokens).toBe(1200);
    expect(calls[0]!.promptTokens).toBeGreaterThan(0);
  });

  it("counts calls that are still on their way", async () => {
    const { gateway, invoke, calls } = setUp([reply(replies.partner)]);
    // Room for one more answer of 1200 tokens and its prompt, not for two.
    calls.push(spent("unpriced", 97_500));
    const both = await Promise.allSettled([1, 2].map(() => gateway.complete("partner", inputs.partner)));
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

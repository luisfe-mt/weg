import { describe, expect, it } from "vitest";
import { getSublevel } from "../content/curriculum";
import type { Sublevel, TalkScenario, VocabularyItem } from "../content/types";
import type { CoachOutput, PartnerInput } from "../ports/ai-gateway";
import type { LemmaTables } from "../ports/lemma-source";
import { aiError, createScriptedAiGateway } from "../test/fakes/ai-gateway";
import { createFixedClock } from "../test/fakes/clock";
import { createFakeGrammarCheck } from "../test/fakes/grammar-check";
import { createLemmaSource } from "../test/fakes/stores";
import {
  FALLBACK_TURN,
  MAX_TURN_WORDS,
  feedbackAfter,
  partnerTurn,
  startGoals,
  toggleGoal,
  type TalkTurn,
} from "./talk";

const entry = (pos: string) => ({ rank: 1, perMillion: 1, pos: [pos], genders: [], plurals: [] });
const tables: LemmaTables = {
  lemmas: new Map([
    ...["gut", "hier", "heute", "morgen", "brot", "später", "schwierig"].map((w) => [w, entry("adv")] as const),
    // Closed class: known although no sublevel here teaches it.
    ["und", entry("conj")] as const,
  ]),
  forms: new Map(),
};

const a22 = getSublevel("A2.2");
const teaching = (id: Sublevel["id"], order: number, ...words: string[]): Sublevel => ({
  ...a22,
  id,
  order,
  vocabulary: words.map((lemma) => ({ lemma, pos: "adverb" }) as VocabularyItem),
});
const sublevels = [
  teaching("A2.1", 3, "gut", "hier"),
  teaching("A2.2", 4, "heute"),
  teaching("B1.1", 5, "später"),
];

const scenario: TalkScenario = {
  ...a22.talkScenarios[0]!,
  sublevel: "A2.2",
  partnerRole: "Bäcker",
  learnerRole: "Kunde",
  partnerOpening: "Hallo.",
  partnerFacts: ["Brot kommt morgen."],
  usefulPhrases: [],
  goals: [
    { en: "Order bread.", es: "Pide pan." },
    { en: "Say goodbye.", es: "Despídete." },
  ],
  limits: { maxPartnerWordsPerTurn: 8, maxTurns: 10 },
};

const history: TalkTurn[] = [
  { speaker: "partner", text: "Hallo." },
  { speaker: "learner", text: "Hallo, ich heiße Ximena." },
];

function setup(...says: (string | Error)[]) {
  const gateway = createScriptedAiGateway({ partner: says.map((say) => (say instanceof Error ? say : { say })) });
  const deps = { gateway, lemmas: createLemmaSource(tables), sublevels };
  const cards = () => gateway.calls.map((call) => (call.input as PartnerInput).card);
  return { deps, cards };
}

const GOOD = "Gut, heute und hier.";

describe("partnerTurn", () => {
  it("returns a reply that passes, asking once", async () => {
    const { deps, cards } = setup(GOOD);
    expect(await partnerTurn(scenario, history, deps)).toEqual({
      say: GOOD,
      model: "fake-model",
      promptVersion: "0.0.0",
    });
    expect(cards()).toHaveLength(1);
    expect(cards()[0]).toMatchObject({ maxWordsPerTurn: 8, knownWords: ["gut", "hier", "heute"] });
  });

  it("opens with the scenario's line without a call", async () => {
    const { deps, cards } = setup();
    expect(await partnerTurn(scenario, [], deps)).toEqual({ say: "Hallo." });
    expect(cards()).toEqual([]);
  });

  it("asks again with the reason when a turn is too long", async () => {
    const { deps, cards } = setup("gut ".repeat(9), GOOD);
    const turn = await partnerTurn(scenario, history, deps);
    expect(turn.say).toBe(GOOD);
    expect(turn.cut).toBeUndefined();
    expect(cards()[1]!.situation).toContain("9 words, the limit is 8");
  });

  it("caps a scenario's limit at the level's", async () => {
    const { deps, cards } = setup(GOOD);
    await partnerTurn({ ...scenario, limits: { maxPartnerWordsPerTurn: 99, maxTurns: 10 } }, history, deps);
    expect(cards()[0]!.maxWordsPerTurn).toBe(MAX_TURN_WORDS.A2);
  });

  it("does not count words of a later sublevel as known", async () => {
    const { deps, cards } = setup("Gut, später.", GOOD);
    await partnerTurn(scenario, history, deps);
    expect(cards()[1]!.situation).toContain("does not know these words: später");
  });

  it("accepts the scenario's own words, closed-class words and the learner's name", async () => {
    const { deps, cards } = setup("Brot kommt morgen und Ximena.");
    await partnerTurn(scenario, history, deps);
    expect(cards()).toHaveLength(1);
  });

  it("does not take an unknown word for a name", async () => {
    const { deps, cards } = setup("Gut, Quastenflosser.", GOOD);
    await partnerTurn(scenario, history, deps);
    expect(cards()).toHaveLength(2);
  });

  it("asks again when the reply corrects the learner", async () => {
    const { deps, cards } = setup("Man sagt: gut.", GOOD);
    await partnerTurn({ ...scenario, partnerFacts: ["Man sagt das."] }, history, deps);
    expect(cards()[1]!.situation).toContain("corrected the learner");
  });

  it("cuts a second long reply after its last sentence that fits, and marks it", async () => {
    const reply = "Gut, heute. Hier und gut. Heute hier und heute hier.";
    const { deps } = setup("gut ".repeat(9), reply);
    const turn = await partnerTurn(scenario, history, deps);
    expect(turn.say).toBe("Gut, heute. Hier und gut.");
    expect(turn.cut).toEqual({ reply, problems: [{ kind: "too-long", words: 10, maxWords: 8 }] });
  });

  it("cuts before an off-level sentence", async () => {
    const { deps } = setup("Gut. Schwierig.", "Gut. Schwierig. Heute.");
    const turn = await partnerTurn(scenario, history, deps);
    expect(turn.say).toBe("Gut.");
    expect(turn.cut?.problems).toEqual([{ kind: "above-level", unknown: ["schwierig"] }]);
  });

  it("never shows English, even when the scenario's words cover it", async () => {
    const english = "Yes, here you are.";
    const { deps } = setup(english, english);
    const turn = await partnerTurn({ ...scenario, partnerFacts: [english] }, history, deps);
    expect(turn.say).toBe(FALLBACK_TURN);
    expect(turn.cut?.problems).toContainEqual({ kind: "english" });
  });

  it("keeps the German sentences before an English one", async () => {
    const reply = "Gut. Thank you.";
    const { deps } = setup(reply, reply);
    expect((await partnerTurn(scenario, history, deps)).say).toBe("Gut.");
  });

  it.each(["am 3. Mai", "z. B.", "um ca.", "zu Dr.", "Zimmer Nr.", "Hauptstr.", "usw.", "bzw.", "inkl.", "evtl."])(
    "does not cut a sentence at the full stop in \"%s\"",
    async (stop) => {
      const reply = `Gut. Hier ${stop} schwierig.`;
      const { deps } = setup(reply, reply);
      const turn = await partnerTurn({ ...scenario, partnerFacts: [`Hier ${stop}`] }, history, deps);
      expect(turn.say).toBe("Gut.");
    },
  );

  it("never ends a cut on an abbreviation", async () => {
    const reply = "Gut. Hier zu Dr.\nSchwierig.";
    const { deps } = setup(reply, reply);
    const turn = await partnerTurn({ ...scenario, partnerFacts: ["Hier zu Dr."] }, history, deps);
    expect(turn.say).toBe("Gut.");
  });

  it("falls back when the first sentence alone is too long", async () => {
    const long = `${"gut ".repeat(9)}. Heute.`;
    const { deps } = setup(long, long);
    expect((await partnerTurn(scenario, history, deps)).say).toBe(FALLBACK_TURN);
  });

  it("uses the cut first reply when asking again fails", async () => {
    const reply = "Gut. Schwierig.";
    const { deps } = setup(reply, aiError("network"));
    expect(await partnerTurn(scenario, history, deps)).toEqual({
      say: "Gut.",
      cut: { reply, problems: [{ kind: "above-level", unknown: ["schwierig"] }] },
      model: "fake-model",
      promptVersion: "0.0.0",
    });
  });

  it("still rejects when aborted while asking again", async () => {
    const { deps } = setup("Schwierig.");
    const abort = new AbortController();
    const complete = deps.gateway.complete.bind(deps.gateway);
    deps.gateway.complete = async (role, input, opts) => {
      const done = await complete(role, input, opts);
      abort.abort();
      return done;
    };
    await expect(partnerTurn(scenario, history, { ...deps, signal: abort.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("accepts a turn that is only a number", async () => {
    const { deps, cards } = setup("3,50.");
    expect((await partnerTurn(scenario, history, deps)).say).toBe("3,50.");
    expect(cards()).toHaveLength(1);
  });

  it("asks again when a reply has no word at all, saying why", async () => {
    const { deps, cards } = setup("...", GOOD);
    await partnerTurn(scenario, history, deps);
    expect(cards()[1]!.situation).toContain("it said nothing");
  });

  it("does not take a question about wording for a correction", async () => {
    const { deps, cards } = setup("Wie sagt man das?");
    await partnerTurn({ ...scenario, partnerFacts: ["Wie sagt man das?"] }, history, deps);
    expect(cards()).toHaveLength(1);
  });

  it("rejects when the gateway fails", async () => {
    const { deps } = setup(aiError("offline"));
    await expect(partnerTurn(scenario, history, deps)).rejects.toMatchObject({ kind: "offline" });
  });
});

describe("feedbackAfter", () => {
  const error: CoachOutput["errors"][number] = {
    wrong: "heiße",
    right: "heisse",
    tag: "spelling",
    hint: "Look again.",
    rule: "A rule.",
  };
  const deps = (gateway: ReturnType<typeof createScriptedAiGateway>, grammar = createFakeGrammarCheck()) => ({
    gateway,
    grammar,
    clock: createFixedClock(),
    sublevel: a22,
    l1: "es" as const,
    lang: "en" as const,
  });

  it("asks the Coach about the learner's turns only", async () => {
    const gateway = createScriptedAiGateway({ coach: [{ errors: [error] }] });
    const talk: TalkTurn[] = [...history, { speaker: "partner", text: "Gut." }, { speaker: "learner", text: "Ja." }];
    const feedback = await feedbackAfter(talk, deps(gateway));
    const text = "Hallo, ich heiße Ximena.\nJa.";
    expect(gateway.calls).toEqual([
      { role: "coach", input: { level: "A2", sublevel: "A2.2", l1: "es", lang: "en", text } },
    ]);
    expect(feedback?.text).toBe(text);
    expect(feedback?.result).toMatchObject({ kind: "feedback", shown: [{ wrong: "heiße" }] });
  });

  it("gives no feedback when neither checker answers", async () => {
    const gateway = createScriptedAiGateway({ coach: [aiError("network")] });
    const feedback = await feedbackAfter(history, deps(gateway, createFakeGrammarCheck(new Error("down"))));
    expect(feedback?.result).toEqual({ kind: "no-feedback" });
  });

  it("asks nobody when the learner said nothing", async () => {
    const gateway = createScriptedAiGateway();
    expect(await feedbackAfter([history[0]!], deps(gateway))).toBeNull();
    expect(gateway.calls).toEqual([]);
  });

  it("rejects when aborted", async () => {
    const signal = AbortSignal.abort();
    await expect(feedbackAfter(history, { ...deps(createScriptedAiGateway()), signal })).rejects.toThrow();
  });
});

describe("goals", () => {
  it("lists the scenario's goals and ticks one", () => {
    const goals = startGoals(scenario);
    expect(goals.map((g) => g.done)).toEqual([false, false]);
    expect(toggleGoal(goals, 1)).toEqual([
      { goal: scenario.goals[0], done: false },
      { goal: scenario.goals[1], done: true },
    ]);
  });
});

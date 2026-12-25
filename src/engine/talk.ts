// Talk turn rules (north star section 7): the Partner's turn is checked in code before the learner
// hears it, and nothing is corrected until the conversation is over.
import type { CefrLevel, Explanation, Sublevel, TalkScenario } from "../content/types";
import type { AiGateway, L1, PartnerInput } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { GrammarCheck } from "../ports/grammar-check";
import type { LemmaSource, LemmaTables } from "../ports/lemma-source";
import { mergeCorrections, type CorrectionResult } from "./correction";
import { checkCoverage, isShowable } from "./coverage";
import { wordsTaughtBy } from "./phrases";

// The longest turn a learner at each level can take in by ear: one short idea at A1, a short
// paragraph at C1. Each is the highest limit any curriculum scenario of that level sets; a
// scenario may ask for less.
export const MAX_TURN_WORDS: Record<CefrLevel, number> = { A1: 20, A2: 30, B1: 40, B2: 55, C1: 60 };

// The same cap and sentence as evals/roles/partner.ts, so the app sends what was measured.
const MAX_LISTED_WORDS = 900;
const TOO_MANY_WORDS = "too many to list: use common everyday words of this sublevel";

/** Said when not one sentence of a reply can be used. A1.1 words only, fits du and Sie. */
export const FALLBACK_TURN = "Wie bitte? Noch einmal, bitte.";

const CLOSED_CLASS_POS = new Set(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "intj"]);

// English words that are never German ("will", "was", "also" and "man" are left out).
const ENGLISH = new Set(
  ("the you your is are please what can does how this that with it of and for my me have yes would like " +
    "here there we they be just need i thank thanks").split(" "),
);

// The Partner answers what the learner meant; these phrases correct the German instead.
const CORRECTION = /(?<!\p{L})(man sagt|sagt man|richtig (ist|heißt|wäre)|du meinst wohl|sie meinen wohl)(?!\p{L})/iu;

export type TalkTurn = PartnerInput["history"][number];

export type TurnProblem =
  | { kind: "too-long"; words: number; maxWords: number }
  | { kind: "above-level"; unknown: string[] }
  | { kind: "english" }
  | { kind: "correction" };

export interface PartnerTurn {
  say: string;
  /** Set only when both replies failed and `say` was cut or replaced: for the log, not the learner. */
  cut?: { reply: string; problems: TurnProblem[] };
  /** Absent for the scenario's opening line, which no model wrote. */
  model?: string;
  promptVersion?: string;
}

export interface PartnerDeps {
  gateway: Pick<AiGateway, "complete">;
  lemmas: LemmaSource;
  /** The whole path: the scenario's sublevel and those before it give the allowed words. */
  sublevels: readonly Sublevel[];
  signal?: AbortSignal;
}

const wordsIn = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;
const tokensOf = (text: string): string[] => text.match(/\p{L}+(?:-\p{L}+)*/gu) ?? [];

/** As in ./reading: a full stop after a number or a single letter ("am 3. Mai") ends no sentence. */
const sentencesOf = (text: string) =>
  text.split(/(?<!\d\.|(?<!\p{L})\p{L}\.)(?<=[.!?…]["“”«»]?)\s+|\n+/u).filter((sentence) => wordsIn(sentence) > 0);

function isEnglish(sentence: string): boolean {
  const words = tokensOf(sentence.toLowerCase());
  const hits = words.filter((word) => ENGLISH.has(word)).length;
  // One such word in a long German sentence can be a title or a product name.
  return hits >= 2 || (hits === 1 && words.length <= 2);
}

interface Rules {
  maxWords: number;
  known: ReadonlySet<string>;
  names: ReadonlySet<string>;
  tables: LemmaTables;
}

function problemsOf(say: string, { maxWords, known, names, tables }: Rules): TurnProblem[] {
  const problems: TurnProblem[] = [];
  const words = wordsIn(say);
  if (words > maxWords) problems.push({ kind: "too-long", words, maxWords });
  const coverage = checkCoverage(say, known, tables, names);
  if (!isShowable(coverage)) problems.push({ kind: "above-level", unknown: coverage.unknown.map((u) => u.lemma) });
  if (sentencesOf(say).some(isEnglish)) problems.push({ kind: "english" });
  if (CORRECTION.test(say)) problems.push({ kind: "correction" });
  return problems;
}

function reasonFor(problem: TurnProblem): string {
  switch (problem.kind) {
    case "too-long":
      return `it had ${problem.words} words, the limit is ${problem.maxWords}`;
    case "above-level":
      return `the learner does not know these words: ${problem.unknown.join(", ")}`;
    case "english":
      return "it was not all German";
    case "correction":
      return "it corrected the learner";
  }
}

/** The longest run of whole sentences from the start that passes every check. */
function cutToFit(reply: string, rules: Rules): string {
  const sentences = sentencesOf(reply);
  for (let end = sentences.length; end > 0; end--) {
    const say = sentences.slice(0, end).join(" ");
    if (problemsOf(say, rules).length === 0) return say;
  }
  return FALLBACK_TURN;
}

/**
 * The Partner's next turn. An empty history gives the scenario's opening line without a call: the
 * evals never measured a Partner that starts a talk. A failed gateway call rejects.
 */
export async function partnerTurn(
  scenario: TalkScenario,
  history: readonly TalkTurn[],
  { gateway, lemmas, sublevels, signal }: PartnerDeps,
): Promise<PartnerTurn> {
  if (history.length === 0) return { say: scenario.partnerOpening };
  const current = sublevels.find((s) => s.id === scenario.sublevel);
  if (!current) throw new Error(`There is no sublevel "${scenario.sublevel}"`);
  const tables = await lemmas.load();
  const taught = new Set(
    sublevels
      .filter((s) => s.order <= current.order)
      .flatMap((s) => s.vocabulary)
      .flatMap((item) => wordsTaughtBy(item.lemma, tables)),
  );
  const closedClass = [...tables.lemmas]
    .filter(([, entry]) => entry.pos.some((pos) => CLOSED_CLASS_POS.has(pos)))
    .map(([lemma]) => lemma);
  // The role-play's own German: without it the Partner could not name the very thing the
  // scenario is about. The evals count it as known too.
  const scenarioWords = [
    scenario.partnerOpening,
    scenario.partnerRole,
    scenario.learnerRole,
    ...(scenario.partnerFacts ?? []),
    ...(scenario.usefulPhrases ?? []).map((phrase) => phrase.de),
  ].flatMap((text) => wordsTaughtBy(text, tables));

  const maxWords = Math.min(MAX_TURN_WORDS[current.cefrLevel], scenario.limits.maxPartnerWordsPerTurn);
  const rules: Rules = {
    maxWords,
    known: new Set([...taught, ...closedClass, ...scenarioWords]),
    // A name the learner brought up ("Ich heiße Ana") is not a hard word.
    names: new Set(history.filter((t) => t.speaker === "learner").flatMap((t) => tokensOf(t.text))),
    tables,
  };
  const card: PartnerInput["card"] = {
    sublevel: scenario.sublevel,
    register: scenario.register,
    partnerRole: scenario.partnerRole,
    learnerRole: scenario.learnerRole,
    situation: scenario.situation.en,
    partnerFacts: scenario.partnerFacts ?? [],
    targetGrammar: scenario.targetGrammar ?? [],
    maxWordsPerTurn: maxWords,
    knownWords: taught.size <= MAX_LISTED_WORDS ? [...taught] : TOO_MANY_WORDS,
  };
  const ask = (situation: string) =>
    gateway.complete("partner", { card: { ...card, situation }, history: [...history] }, { signal });

  const first = await ask(card.situation);
  const problems = problemsOf(first.output.say, rules);
  if (problems.length === 0) {
    return { say: first.output.say, model: first.model, promptVersion: first.promptVersion };
  }
  // The card has no field for a reason (that would be a new prompt version and eval run), so it
  // goes with the situation. The second reply is checked like the first.
  const second = await ask(
    `${card.situation}\nYour last answer could not be used: ${problems.map(reasonFor).join("; ")}. ` +
      "Answer again, shorter and simpler, in German.",
  );
  const reply = second.output.say;
  const left = problemsOf(reply, rules);
  return {
    say: left.length === 0 ? reply : cutToFit(reply, rules),
    ...(left.length > 0 && { cut: { reply, problems: left } }),
    model: second.model,
    promptVersion: second.promptVersion,
  };
}

export interface FeedbackDeps {
  gateway: Pick<AiGateway, "complete">;
  grammar: GrammarCheck;
  clock: Clock;
  sublevel: Pick<Sublevel, "id" | "cefrLevel">;
  l1: L1;
  lang: L1;
  signal?: AbortSignal;
}

export interface TalkFeedback {
  /** The learner's turns, one a line: the text the corrections' offsets point into. */
  text: string;
  result: CorrectionResult;
}

/**
 * Feedback on the learner's turns. Call it only when the conversation has ended. Null when the
 * learner said nothing: there is then nothing to praise or correct.
 */
export async function feedbackAfter(
  history: readonly TalkTurn[],
  { gateway, grammar, clock, sublevel, l1, lang, signal }: FeedbackDeps,
): Promise<TalkFeedback | null> {
  const text = history
    .filter((turn) => turn.speaker === "learner")
    .map((turn) => turn.text.trim())
    .filter((line) => line !== "")
    .join("\n")
    .normalize("NFC");
  if (text === "") return null;
  const input = { level: sublevel.cefrLevel, sublevel: sublevel.id, l1, lang, text };
  // Either checker may be unreachable; mergeCorrections says what can still be shown.
  const [coach, matches] = await Promise.all([
    gateway.complete("coach", input, { signal }).then((done) => done.output.errors, () => undefined),
    grammar.check(text).catch(() => undefined),
  ]);
  signal?.throwIfAborted();
  return { text, result: mergeCorrections(text, coach, matches, { lang, sublevelId: sublevel.id, clock }) };
}

export interface GoalState {
  goal: Explanation;
  done: boolean;
}

/**
 * The scenario's goals as a checklist. The learner ticks them: code cannot tell from free German
 * whether one was reached, and no model has been tested on judging it.
 */
export const startGoals = (scenario: TalkScenario): GoalState[] =>
  scenario.goals.map((goal) => ({ goal, done: false }));

export const toggleGoal = (goals: readonly GoalState[], index: number): GoalState[] =>
  goals.map((state, i) => (i === index ? { ...state, done: !state.done } : state));

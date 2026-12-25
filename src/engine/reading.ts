// North star section 6, module 3: today's text is on today's theme and grammar, at 95% known
// words or not at all. The model is asked for that; checkCoverage decides.
import type { GrammarPoint, Sublevel, Theme } from "../content/types";
import type { AiGateway, Completion, GeneratorInput } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { KnownLemmas } from "../ports/known-lemmas";
import type { LemmaSource } from "../ports/lemma-source";
import type { TextStore } from "../ports/text-store";
import { checkCoverage, isShowable, type CoverageResult } from "./coverage";
import { wordsTaughtBy } from "./phrases";
import { INNER_STOP } from "./stops";
import { listedWords } from "./text-request";

const MAX_TRIES = 3;
// A text shorter or longer than this, in words asked for, is not shown: "Hallo" alone is 100% known.
const MIN_LENGTH_FACTOR = 0.5;
const MAX_LENGTH_FACTOR = 2;
const MAX_SHADOW_LINES = 5;
const MAX_SHADOW_WORDS = 15;

// The little words that hold a sentence together. A learner has no card for every "der" or
// "und" before reading it, so those the curriculum teaches up to today count as known.
const CLOSED_CLASS = new Set(["article", "pronoun", "preposition", "conjunction", "particle"]);

export interface ReadingInput {
  /** Today's sublevel, and every one before it on the path. */
  sublevel: Sublevel;
  earlierSublevels: readonly Sublevel[];
  theme: Theme;
  grammar: GrammarPoint;
  /** Lemmas of today's new cards. */
  newLemmas: readonly string[];
  textType: string;
  /** Length to ask for. A text under half of it, new or stored, is not shown. */
  words: number;
  signal?: AbortSignal;
}

export interface ReadingDeps {
  ai: AiGateway;
  lemmas: LemmaSource;
  known: KnownLemmas;
  texts: TextStore;
  clock: Clock;
}

export type TodaysText =
  | { kind: "none" }
  | {
      kind: "text";
      fromCache: boolean;
      textId: string;
      title: string;
      text: string;
      /** Share of known words, 0.95 or more. */
      coverage: number;
      model: string;
      promptVersion: string;
      /** For tap-to-card. */
      unknown: CoverageResult["unknown"];
      shadowLines: string[];
    };

const wordsIn = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

/** Stands for a full stop that ends no sentence, while the text is split. */
const HELD_STOP = "\u0001";

/** The first 5 sentences of 15 words or fewer, as written, without a dialogue turn's dash. */
export function shadowLines(text: string): string[] {
  return (
    text
      .replace(INNER_STOP, HELD_STOP)
      .split(/(?<=[.!?…]["“”«»]?)\s+|\n+/u)
      .map((sentence) => sentence.replaceAll(HELD_STOP, "."))
      .map((sentence) => sentence.replace(/^\s*[–—-]\s*/u, "").trim())
      .filter((sentence) => wordsIn(sentence) > 0 && wordsIn(sentence) <= MAX_SHADOW_WORDS)
      .slice(0, MAX_SHADOW_LINES)
  );
}

/**
 * Asks the Generator up to 3 times, naming the unknown words of the last draft. When none of
 * the tries passes, or the gateway fails, the newest stored text that passes today is used.
 * Rejects only when `signal` aborts, or a store or the lemma tables fail.
 */
export async function getTodaysText(input: ReadingInput, deps: ReadingDeps): Promise<TodaysText> {
  const { sublevel, theme, grammar, signal } = input;
  const [tables, learned] = await Promise.all([deps.lemmas.load(), deps.known.all()]);
  const closedClass = [...input.earlierSublevels, sublevel]
    .flatMap((s) => s.vocabulary)
    .filter((item) => CLOSED_CLASS.has(item.pos))
    .map((item) => item.lemma);
  const known = new Set([...learned, ...input.newLemmas, ...closedClass]);

  // Coverage reads single words. The model is still offered a phrase whole, as it is taught.
  const readable = new Set([...known].flatMap((lemma) => [lemma, ...wordsTaughtBy(lemma, tables)]));

  // The Generator's reply has no list of names, so no skipped word is a declared one.
  const measure = (text: string) => checkCoverage(text, readable, tables, new Set());
  const show = (
    stored: { id: string; title: string; text: string; model: string; promptVersion: string },
    result: CoverageResult,
    fromCache: boolean,
  ): TodaysText => ({
    kind: "text",
    fromCache,
    textId: stored.id,
    title: stored.title,
    text: stored.text,
    coverage: result.knownShare,
    model: stored.model,
    promptVersion: stored.promptVersion,
    unknown: result.unknown,
    shadowLines: shadowLines(stored.text),
  });

  const request: GeneratorInput = {
    sublevel: sublevel.id,
    textType: input.textType,
    theme: theme.title.de,
    grammar: [{ id: grammar.id, title: grammar.title.de }],
    words: input.words,
    allowedWordsAre: "every word the learner knows",
    allowedWords: listedWords({
      known,
      newLemmas: input.newLemmas,
      sublevel,
      earlierSublevels: input.earlierSublevels,
      lemmas: tables.lemmas,
    }),
  };
  const wrongLength = (text: string) => {
    const length = wordsIn(text);
    return length < input.words * MIN_LENGTH_FACTOR || length > input.words * MAX_LENGTH_FACTOR;
  };
  let repair: Pick<GeneratorInput, "draft" | "replaceWords"> = {};

  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    let reply: Completion<"generator">;
    try {
      reply = await deps.ai.complete("generator", { ...request, ...repair }, { signal });
    } catch {
      // Offline, blocked, over budget or invalid: asking again here would not help.
      signal?.throwIfAborted();
      break;
    }
    // A reply that arrives after the learner has left is neither stored nor shown.
    signal?.throwIfAborted();

    const { title, text } = reply.output;
    const result = measure(text);
    const badLength = wrongLength(text);
    if (!badLength && isShowable(result)) {
      const stored = await deps.texts.save({
        sublevelId: sublevel.id,
        themeId: theme.id,
        grammarPointId: grammar.id,
        title,
        text,
        coverage: result.knownShare,
        model: reply.model,
        promptVersion: reply.promptVersion,
        createdAt: deps.clock.now().toISOString(),
      });
      return show(stored, result, false);
    }
    // A repair keeps the draft's length, so one of the wrong length is not sent back: start afresh.
    repair =
      badLength || result.unknown.length === 0 ? {} : { draft: text, replaceWords: result.unknown.map((u) => u.lemma) };
  }

  for (const stored of await deps.texts.list({ sublevelId: sublevel.id })) {
    // Measured again: the stored share was true for the words known on the day it was made.
    const result = measure(stored.text);
    if (!wrongLength(stored.text) && isShowable(result)) return show(stored, result, true);
  }
  return { kind: "none" };
}

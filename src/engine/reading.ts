// North star section 6, module 3: today's text is on today's theme and grammar, at 95% known
// words or not at all. The model is asked for that; checkCoverage decides.
import type { GrammarPoint, Sublevel, Theme } from "../content/types";
import type { AiGateway, Completion } from "../ports/ai-gateway";
import type { Clock } from "../ports/clock";
import type { KnownLemmas } from "../ports/known-lemmas";
import type { LemmaSource } from "../ports/lemma-source";
import type { TextStore } from "../ports/text-store";
import type { CoverageResult } from "./coverage";
import { measureText, textRequest, wordsIn, writeText } from "./text-request";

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

/** The first 5 sentences of 15 words or fewer, as written, without a dialogue turn's dash. */
export function shadowLines(text: string): string[] {
  return (
    text
      // A full stop after a number or a single letter ("am 3. Mai", "z. B.") ends no sentence.
      .split(/(?<!\d\.|(?<!\p{L})\p{L}\.)(?<=[.!?…]["“”«»]?)\s+|\n+/u)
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
  const { request, known } = textRequest({
    sublevel: sublevel.id,
    cefrLevel: sublevel.cefrLevel,
    theme: theme.title.de,
    grammar: [{ id: grammar.id, title: grammar.title.de }],
    known: [...learned, ...input.newLemmas, ...closedClass],
    sublevelWords: sublevel.vocabulary.map((item) => item.lemma),
    newLemmas: input.newLemmas,
  });
  const measure = { known, tables, names: tables.names ?? new Set<string>() };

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

  const written = await writeText(request, measure, async (generatorInput) => {
    let reply: Completion<"generator">;
    try {
      reply = await deps.ai.complete("generator", generatorInput, { signal });
    } catch {
      // Offline, blocked, over budget or invalid: asking again here would not help.
      signal?.throwIfAborted();
      return undefined;
    }
    // A reply that arrives after the learner has left is neither stored nor shown.
    signal?.throwIfAborted();
    return reply;
  });
  if (written) {
    const { reply, result } = written;
    const stored = await deps.texts.save({
      sublevelId: sublevel.id,
      themeId: theme.id,
      grammarPointId: grammar.id,
      title: reply.output.title,
      text: reply.output.text,
      coverage: result.knownShare,
      model: reply.model,
      promptVersion: reply.promptVersion,
      createdAt: deps.clock.now().toISOString(),
    });
    return show(stored, result, false);
  }

  for (const stored of await deps.texts.list({ sublevelId: sublevel.id })) {
    // Measured again: the stored share was true for the words known on the day it was made.
    const { result, showable } = measureText(stored.text, { ...measure, words: request.words });
    if (showable) return show(stored, result, true);
  }
  return { kind: "none" };
}

// What the Generator is asked for and which reply may be shown, shared by the app (reading.ts)
// and its eval (evals/roles/generator.ts), so that the score is what a learner gets.
// Node runs the eval without a build step, hence the file extensions on the imports.
import type { CefrLevel, GrammarPoint, Sublevel, Theme, VocabularyItem } from "../content/types.ts";
import type { GeneratorInput, GeneratorOutput } from "../ports/ai-gateway.ts";
import type { LemmaTables } from "../ports/lemma-source.ts";
import { checkCoverage, isShowable, type CoverageResult, type CoverageTables } from "./coverage.ts";
import { wordsTaughtBy } from "./phrases.ts";

/** About the middle length of the texts the gold bank holds, per level. */
export const TEXT_WORDS: Record<CefrLevel, number> = { A1: 50, A2: 80, B1: 110, B2: 120, C1: 125 };
export const TEXT_TYPE = "description";
/** A longer list is not sent: it would not fit, with the answer, in a free tier's minute of tokens. */
export const MAX_LISTED_WORDS = 900;
const MAX_TRIES = 3;
// A text shorter or longer than this, in words asked for, is not shown: "Hallo" alone is 100% known.
const MIN_LENGTH_FACTOR = 0.5;
const MAX_LENGTH_FACTOR = 2;

// The little words that hold a sentence together. A learner has no card for every "der" or
// "und" before reading it, so those the curriculum teaches up to today count as known.
const CLOSED_CLASS = new Set(["article", "pronoun", "preposition", "conjunction", "particle"]);

export const wordsIn = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

/** The names in data/names/de-names.tsv: a header line, then one name per line. */
export const parseNames = (tsv: string): ReadonlySet<string> => new Set(tsv.split(/\r?\n/).slice(1).filter(Boolean));

export interface ListedWordsInput {
  /** Every word the learner knows today, today's new ones included. */
  known: ReadonlySet<string>;
  /** Lemmas of today's new cards. */
  newLemmas: readonly string[];
  sublevel: Sublevel;
  earlierSublevels: readonly Sublevel[];
  /** Ranks the known words that no sublevel up to today teaches. */
  lemmas: LemmaTables["lemmas"];
}

/**
 * At most 900 of the known words, in alphabetical order. Today's new words come first, then this
 * sublevel's, then all others; within each group the most frequent first.
 */
export function listedWords({ known, newLemmas, sublevel, earlierSublevels, lemmas }: ListedWordsInput): string[] {
  const rank = new Map<string, number>();
  const note = (item: VocabularyItem) =>
    rank.set(item.lemma, Math.min(item.frequencyRank, rank.get(item.lemma) ?? Infinity));
  [...earlierSublevels, sublevel].flatMap((s) => s.vocabulary).forEach(note);
  const rankOf = (word: string) => rank.get(word) ?? lemmas.get(word)?.rank ?? Infinity;

  const today = new Set(newLemmas);
  const here = new Set(sublevel.vocabulary.map((item) => item.lemma));
  const group = (word: string) => (today.has(word) ? 0 : here.has(word) ? 1 : 2);

  return (
    [...known]
      // Two words without a rank give NaN here, which `||` passes on to the spelling.
      .sort((a, b) => group(a) - group(b) || rankOf(a) - rankOf(b) || (a < b ? -1 : 1))
      .slice(0, MAX_LISTED_WORDS)
      .sort()
  );
}

export interface TextTask {
  /** Today's sublevel, and every one before it on the path. */
  sublevel: Sublevel;
  earlierSublevels: readonly Sublevel[];
  theme: Theme;
  grammar: GrammarPoint;
  /** The stored known words. */
  learned: Iterable<string>;
  /** Lemmas of today's new cards. */
  newLemmas: readonly string[];
  tables: Pick<LemmaTables, "lemmas" | "forms">;
}

/**
 * The request for a text, and the words the text is measured against. The model is offered whole
 * lemmas, a phrase as it is taught; the measure also reads the words inside a phrase.
 */
export function textRequest(task: TextTask): { request: GeneratorInput; readable: ReadonlySet<string> } {
  const { sublevel, earlierSublevels, theme, grammar, newLemmas, tables } = task;
  const closedClass = [...earlierSublevels, sublevel]
    .flatMap((s) => s.vocabulary)
    .filter((item) => CLOSED_CLASS.has(item.pos))
    .map((item) => item.lemma);
  const known = new Set([...task.learned, ...newLemmas, ...closedClass]);
  return {
    readable: new Set([...known].flatMap((lemma) => [lemma, ...wordsTaughtBy(lemma, tables)])),
    request: {
      sublevel: sublevel.id,
      textType: TEXT_TYPE,
      theme: theme.title.de,
      grammar: [{ id: grammar.id, title: grammar.title.de }],
      words: TEXT_WORDS[sublevel.cefrLevel],
      allowedWordsAre: "every word the learner knows",
      allowedWords: listedWords({ known, newLemmas, sublevel, earlierSublevels, lemmas: tables.lemmas }),
    },
  };
}

export interface Measure {
  words: number;
  readable: ReadonlySet<string>;
  tables: CoverageTables;
  names: ReadonlySet<string>;
}

/** Whether `text` may be shown. A name must be listed: the Generator's reply declares none. */
export function measureText(text: string, { words, readable, tables, names }: Measure) {
  const result = checkCoverage(text, readable, tables, names);
  const length = wordsIn(text);
  const badLength = length < words * MIN_LENGTH_FACTOR || length > words * MAX_LENGTH_FACTOR;
  return { result, length, badLength, showable: !badLength && isShowable(result) };
}

/**
 * Asks up to 3 times, saying what was wrong with the last draft (its unknown words or its length),
 * and returns the first reply that may be shown. `ask` returns undefined to give up early. `attempt` counts from 0.
 */
export async function writeText<Reply extends { output: GeneratorOutput }>(
  request: GeneratorInput,
  measure: Omit<Measure, "words">,
  ask: (input: GeneratorInput, attempt: number) => Promise<Reply | undefined>,
): Promise<{ reply: Reply; result: CoverageResult } | undefined> {
  let repair: Pick<GeneratorInput, "draft" | "replaceWords" | "lengthProblem"> = {};
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const reply = await ask({ ...request, ...repair }, attempt);
    if (!reply) return undefined;
    const { text } = reply.output;
    const { result, length, badLength, showable } = measureText(text, { ...measure, words: request.words });
    if (showable) return { reply, result };
    if (badLength) {
      // A repair keeps the draft's length, so such a draft is not sent back. The numbers are:
      // the same request again would get the same answer from the model.
      const problem = length > request.words ? "too long" : "too short";
      repair = { lengthProblem: { problem, had: length, wanted: request.words } };
    } else {
      repair = result.unknown.length === 0 ? {} : { draft: text, replaceWords: result.unknown.map((u) => u.lemma) };
    }
  }
  return undefined;
}

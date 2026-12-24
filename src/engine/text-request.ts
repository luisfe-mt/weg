// What the Generator is asked for and which reply may be shown, shared by the app (reading.ts)
// and its eval (evals/roles/generator.ts), so that the score is what a learner gets.
// Node runs the eval without a build step, hence the file extensions on the imports.
import type { CefrLevel } from "../content/types.ts";
import type { GeneratorInput, GeneratorOutput } from "../ports/ai-gateway.ts";
import { checkCoverage, isShowable, type CoverageResult, type CoverageTables } from "./coverage.ts";

/** About the middle length of the texts the gold bank holds, per level. */
export const TEXT_WORDS: Record<CefrLevel, number> = { A1: 50, A2: 80, B1: 110, B2: 120, C1: 125 };
export const TEXT_TYPE = "description";
const MAX_TRIES = 3;
// A text shorter or longer than this, in words asked for, is not shown: "Hallo" alone is 100% known.
const MIN_LENGTH_FACTOR = 0.5;
const MAX_LENGTH_FACTOR = 2;
/**
 * A longer list is not sent: at about 9 characters a word it would not fit, with the answer, in
 * a free tier's 8,000 tokens a minute. The eval has always sent up to this many.
 */
export const MAX_LISTED_WORDS = 900;

export const wordsIn = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

/** The names in data/names/de-names.tsv: a header line, then one name per line. */
export const parseNames = (tsv: string): ReadonlySet<string> => new Set(tsv.split(/\r?\n/).slice(1).filter(Boolean));

export interface TextTask {
  sublevel: string;
  cefrLevel: CefrLevel;
  /** The theme's German title. */
  theme: string;
  grammar: GeneratorInput["grammar"];
  /** Every lemma the learner knows, today's new ones included. A phrase counts as its words. */
  known: Iterable<string>;
  /** The vocabulary of the sublevel: what is listed when `known` is too long. */
  sublevelWords: readonly string[];
  /** Lemmas of today's new cards, listed either way. */
  newLemmas: readonly string[];
}

const eachWord = (lemmas: Iterable<string>) => new Set([...lemmas].flatMap((lemma) => lemma.split(/\s+/)));

/** The request for a text, and the words it is measured against. */
export function textRequest(task: TextTask): { request: GeneratorInput; known: ReadonlySet<string> } {
  const known = eachWord(task.known);
  const all = known.size <= MAX_LISTED_WORDS;
  return {
    known,
    request: {
      sublevel: task.sublevel,
      textType: TEXT_TYPE,
      theme: task.theme,
      grammar: task.grammar,
      words: TEXT_WORDS[task.cefrLevel],
      allowedWordsAre: all ? "every word the learner knows" : "this sublevel's theme words only",
      allowedWords: [...(all ? known : eachWord([...task.sublevelWords, ...task.newLemmas]))].sort(),
    },
  };
}

export interface Measure {
  words: number;
  known: ReadonlySet<string>;
  tables: CoverageTables;
  names: ReadonlySet<string>;
}

/** Whether `text` may be shown. A name must be listed: the Generator's reply declares none. */
export function measureText(text: string, { words, known, tables, names }: Measure) {
  const result = checkCoverage(text, known, tables, names);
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

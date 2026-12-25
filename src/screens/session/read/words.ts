// The words of a text, and what the app can say about one of them.
import type { VocabularyItem } from "@/content/types";
import { BLANK, CLAUSE_PUNCTUATION, splitVerbs, verbWithZu } from "@/engine/separable";
import { INNER_STOP } from "@/engine/stops";
import type { LemmaTables } from "@/ports/lemma-source";

export interface Word {
  /** As written. */
  text: string;
  /** Position among all words of the text. */
  index: number;
  sentenceStart: boolean;
  /** The words of its sentence, clause by clause, and its place among them. */
  clauses: string[][];
  at: number;
}

/** A run without spaces: its punctuation stays on the same line as its word. */
export type Chunk = Array<string | Word>;

const SENTENCE_END = /[.!?:;…]/;
/** Stands for a full stop that ends no sentence, while a line is split. */
const HELD_STOP = "\u0001";

/** Lines of the text (a dialogue has one turn per line), each split at its spaces. */
export function splitText(text: string): Chunk[][] {
  let index = 0;
  return text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line) => {
      let clauses: string[][] = [[]];
      let at = 0;
      let sentenceStart = true;
      return line
        .replace(INNER_STOP, HELD_STOP)
        .trim()
        .split(/\s+/)
        .map((run) => {
          // The same word pattern as the coverage check. Odd parts are words.
          const chunk: Chunk = run.split(/(\p{L}+(?:-\p{L}+)*)/u).map((part, i) => {
            if (i % 2 === 0) {
              if (/_{2,}/.test(part)) {
                clauses.at(-1)!.push(BLANK);
                at++;
              }
              if (SENTENCE_END.test(part)) sentenceStart = true;
              // A dash alone between two spaces ends a clause too.
              if (CLAUSE_PUNCTUATION.test(part) || part === "-") clauses.push([]);
              return part.replaceAll(HELD_STOP, ".");
            }
            if (sentenceStart) {
              clauses = [[]];
              at = 0;
            }
            const word: Word = { text: part, index: index++, sentenceStart, clauses, at: at++ };
            sentenceStart = false;
            clauses.at(-1)!.push(part);
            return word;
          });
          return chunk;
        });
    });
}

/** How many words the block's summary reports: numbers count, a lone dash does not. */
export const countWords = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

const lower = (text: string) => text.toLocaleLowerCase("de");
/** A capital at the start of a sentence says nothing about the word. */
const spellings = (word: Word) => (word.sentenceStart ? [word.text, lower(word.text)] : [word.text]);

/** The base words a word as written may belong to; empty when the tables do not have it. */
export function baseWords(word: Word, tables: LemmaTables): string[] {
  const lookUp = (form: string) => tables.forms.get(form) ?? (tables.lemmas.has(form) ? [form] : []);
  const found = spellings(word).flatMap(lookUp);
  // A capitalised word inside a sentence that no table has as written.
  const bases = found.length ? found : lookUp(lower(word.text));
  const withZu = bases.length ? undefined : verbWithZu(lower(word.text), tables);
  return [...new Set(withZu ? [withZu] : bases)];
}

const bare = (lemma: string) => lemma.replace(/^sich /, "");

// Built once for a vocabulary, not for every word on every render.
const taughtOf = new WeakMap<readonly VocabularyItem[], ReadonlySet<string>>();
function taughtBy(vocabulary: readonly VocabularyItem[]): ReadonlySet<string> {
  const taught = taughtOf.get(vocabulary) ?? new Set(vocabulary.map((v) => bare(v.lemma)));
  taughtOf.set(vocabulary, taught);
  return taught;
}

/** The joined verbs, when the word is the verb of a split verb: the same rule as the coverage check. */
export function splitLemmas(word: Word, tables: LemmaTables, vocabulary: readonly VocabularyItem[]): string[] {
  const lemmasOf = (text: string, first: boolean) =>
    baseWords({ ...word, text, sentenceStart: first }, tables);
  return splitVerbs(word.clauses, lemmasOf, taughtBy(vocabulary), tables).find((s) => s.verb === word.at)?.lemmas ?? [];
}

/** The vocabulary this word may be: only those have a meaning and can be a card. */
export function findItems(word: Word, tables: LemmaTables, vocabulary: readonly VocabularyItem[]): VocabularyItem[] {
  const forms = new Set([...spellings(word), ...baseWords(word, tables)]);
  const split = splitLemmas(word, tables, vocabulary);
  const joined = vocabulary.filter((v) => v.pos === "verb" && v.verb.separable && split.includes(bare(v.lemma)));
  const written = vocabulary.filter(
    (item) =>
      !joined.includes(item) && (forms.has(bare(item.lemma)) || (item.pos === "noun" && item.plural === word.text)),
  );
  // The joined verb first. The bare one stays, so that a wrong join never hides the right card.
  // The most frequent base word first.
  const often = (item: VocabularyItem) => tables.lemmas.get(bare(item.lemma))?.perMillion ?? 0;
  return [...joined, ...written.sort((a, b) => often(b) - often(a))];
}

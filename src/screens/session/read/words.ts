// The words of a text, and what the app can say about one of them.
import type { VocabularyItem } from "@/content/types";
import { endsClause } from "@/engine/separable";
import type { LemmaTables } from "@/ports/lemma-source";

export interface Word {
  /** As written. */
  text: string;
  /** Position among all words of the text. */
  index: number;
  sentenceStart: boolean;
  /** The words after it in the same clause, where a separable prefix would be. */
  rest: string[];
}

/** A run without spaces: its punctuation stays on the same line as its word. */
export type Chunk = Array<string | Word>;

const SENTENCE_END = /[.!?:;…]/;
const CLAUSE_END = /[.!?:;…,()–—]|^-$/;

/** Lines of the text (a dialogue has one turn per line), each split at its spaces. */
export function splitText(text: string): Chunk[][] {
  let index = 0;
  return text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line) => {
      let clause: Word[] = [];
      let sentenceStart = true;
      return line
        .trim()
        .split(/\s+/)
        .map((run) => {
          // The same word pattern as the coverage check. Odd parts are words.
          const chunk: Chunk = run.split(/(\p{L}+(?:-\p{L}+)*)/u).map((part, i) => {
            if (i % 2 === 0) {
              if (SENTENCE_END.test(part)) sentenceStart = true;
              if (CLAUSE_END.test(part)) clause = [];
              return part;
            }
            const word: Word = { text: part, index: index++, sentenceStart, rest: [] };
            sentenceStart = false;
            for (const earlier of clause) earlier.rest.push(part);
            clause.push(word);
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
  return [...new Set(found.length ? found : lookUp(lower(word.text)))];
}

/** The vocabulary this word may be: only those have a meaning and can be a card. */
export function findItems(word: Word, tables: LemmaTables, vocabulary: readonly VocabularyItem[]): VocabularyItem[] {
  const forms = new Set([...spellings(word), ...baseWords(word, tables)]);
  const prepositions = new Set(vocabulary.filter((v) => v.pos === "preposition").map((v) => v.lemma));
  const ends = word.rest.filter((_, i) => endsClause(word.rest, i, (w) => prepositions.has(w)));
  const split: VocabularyItem[] = [];
  const found = vocabulary.filter((item) => {
    const lemma = item.lemma.replace(/^sich /, "");
    if (forms.has(lemma) || (item.pos === "noun" && item.plural === word.text)) return true;
    // "Ich rufe dich an." is anrufen: the prefix closes the clause.
    const joined =
      item.pos === "verb" &&
      item.verb.separable &&
      ends.some((prefix) => lemma.startsWith(prefix) && forms.has(lemma.slice(prefix.length)));
    if (joined) split.push(item);
    return joined;
  });
  // A card made from a split verb is for the joined verb, not for the bare one.
  return split.length ? split : found;
}

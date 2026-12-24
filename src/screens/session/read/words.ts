// The words of a text, and what the app can say about one of them.
import type { Sublevel, VocabularyItem } from "@/content/types";
import type { LemmaTables } from "@/ports/lemma-source";

export interface Word {
  /** As written. */
  text: string;
  /** Position among all words of the text. */
  index: number;
  sentenceStart: boolean;
  /** The words after it in the same sentence, where a separable prefix would be. */
  rest: string[];
}

/** A run without spaces: its punctuation stays on the same line as its word. */
export type Chunk = Array<string | Word>;

/** Lines of the text (a dialogue has one turn per line), each split at its spaces. */
export function splitText(text: string): Chunk[][] {
  let index = 0;
  return text
    .split(/\n+/)
    .filter((line) => line.trim())
    .map((line) => {
      let sentence: Word[] = [];
      return line
        .trim()
        .split(/\s+/)
        .map((run) => {
          // The same word pattern as the coverage check. Odd parts are words.
          const chunk: Chunk = run.split(/(\p{L}+(?:-\p{L}+)*)/u).map((part, i) => {
            if (i % 2 === 0) {
              if (/[.!?:;…]/.test(part)) sentence = [];
              return part;
            }
            const word: Word = { text: part, index: index++, sentenceStart: sentence.length === 0, rest: [] };
            for (const earlier of sentence) earlier.rest.push(part);
            sentence.push(word);
            return word;
          });
          return chunk;
        });
    });
}

/** How many words the block's summary reports: numbers count, a lone dash does not. */
export const countWords = (text: string) => text.split(/\s+/).filter((part) => /[\p{L}\p{N}]/u.test(part)).length;

/** The base words a word as written may belong to; empty when the tables do not have it. */
export function baseWords(word: Word, tables: LemmaTables): string[] {
  const lookUp = (form: string) => tables.forms.get(form) ?? (tables.lemmas.has(form) ? [form] : []);
  const exact = lookUp(word.text);
  // A capital at the start of a sentence says nothing about the word.
  const lower = word.sentenceStart || exact.length === 0 ? lookUp(word.text.toLocaleLowerCase("de")) : [];
  return [...new Set([...exact, ...lower])];
}

const withoutSich = (lemma: string) => lemma.replace(/^sich /, "");

/** The sublevel's vocabulary this word may be: only those have a meaning and can be a card. */
export function findItems(word: Word, tables: LemmaTables, sublevel: Sublevel): VocabularyItem[] {
  const forms = new Set([word.text, ...baseWords(word, tables)]);
  if (word.sentenceStart) forms.add(word.text.toLocaleLowerCase("de"));
  return sublevel.vocabulary.filter((item) => {
    const lemma = withoutSich(item.lemma);
    if (forms.has(lemma) || (item.pos === "noun" && item.plural === word.text)) return true;
    // "Ich rufe dich an." is anrufen.
    return (
      item.pos === "verb" && item.verb.separable && word.rest.some((prefix) => forms.has(lemma.slice(prefix.length)) && lemma.startsWith(prefix))
    );
  });
}

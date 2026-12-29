// Shadowing: where does what was heard differ from the line that was to be said? A comparison of
// words, never a score (north star, section 6, module 4).
import { saysNumber } from "./number-words";

export interface MarkedWord {
  /** As written, with its punctuation. */
  word: string;
  /** No counterpart in the other text. */
  differs: boolean;
}

export interface Comparison {
  /** What was heard: marked words were added or are other words than the line's. */
  heard: MarkedWord[];
  /** The line: marked words were left out or heard as something else. */
  line: MarkedWord[];
}

/** The recogniser writes these as signs. */
const SIGNS: Record<string, string> = { "€": "euro", "%": "prozent" };

/** Capitals and punctuation say nothing about what was spoken. Umlauts and ß stay. */
const key = (word: string) =>
  (SIGNS[word.replace(/[.,!?;:]+$/, "")] ?? word)
    .normalize("NFC")
    .toLocaleLowerCase("de")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** "€10", "10€" and "20%" are two words each, said in the order "10 €". */
const splitSigns = (text: string) =>
  text.replace(/€\s*(\d+(?:[.,]\d+)*)/g, "$1 €").replace(/(?<=\S)[€%]/g, " $&");

/** A token of punctuation only, such as a dash, is not a word. */
const words = (text: string) =>
  splitSigns(text)
    .split(/\s+/)
    .map((word) => ({ word, key: key(word) }))
    .filter((token) => token.key !== "");

type Token = ReturnType<typeof words>[number];
/** The same spoken word, also when one side has it in digits. */
const same = (a: Token, b: Token) => a.key === b.key || saysNumber(a.key, b.word) || saysNumber(b.key, a.word);

export function compareWithLine(line: string, heard: string): Comparison {
  const a = words(line);
  const b = words(heard);
  // The longest common subsequence, so that one word left out or added does not shift the rest.
  // common[i][j]: how many words a from i and b from j still share.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] =
        same(a[i]!, b[j]!) ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const inLine = new Set<number>();
  const inHeard = new Set<number>();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (same(a[i]!, b[j]!)) {
      inLine.add(i++);
      inHeard.add(j++);
    } else if (common[i + 1]![j]! >= common[i]![j + 1]!) i++;
    else j++;
  }
  return {
    heard: b.map(({ word }, j) => ({ word, differs: !inHeard.has(j) })),
    line: a.map(({ word }, i) => ({ word, differs: !inLine.has(i) })),
  };
}

// The checked list of words that mean the same (data/word-pairs/, CC BY-SA 4.0), bundled by
// Vite. Its shape is checked against schemas/word-pairs.schema.json by `npm run validate`.
import list from "../../data/word-pairs/pairs.json";
import type { IsPair } from "../engine/scheduler";

/** A test for "these two cards are a pair", in either order and never by way of a third card. */
export function pairCheck(pairs: readonly { a: string; b: string }[]): IsPair {
  const listed = new Set(pairs.flatMap(({ a, b }) => [`${a} ${b}`, `${b} ${a}`]));
  return (a, b) => listed.has(`${a.id} ${b.id}`);
}

export const isPair = pairCheck(list.pairs);

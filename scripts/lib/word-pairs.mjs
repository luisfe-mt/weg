// The checks on data/word-pairs/ that a schema cannot express, and the rule that says which
// cards could be a pair, so that a new one is noticed. See data/word-pairs/README.md.

import { createHash } from "node:crypto";

const key = (a, b) => [a, b].sort().join(" + ");

/** What is wrong with the lists. `cards` maps a card id to its vocabulary item. */
export function pairProblems(data, cards) {
  const problems = [];
  const seen = new Set();
  for (const { a, b } of [...data.pairs, ...data.notAccepted]) {
    const name = key(a, b);
    for (const id of [a, b]) if (!cards.has(id)) problems.push(`${name}: ${id} is not in curriculum/`);
    if (a === b) problems.push(`${name}: a card is paired with itself`);
    if (cards.has(a) && cards.has(b) && cards.get(a).pos !== cards.get(b).pos) {
      problems.push(`${name}: the cards have different word classes`);
    }
    if (seen.has(name)) problems.push(`${name}: listed twice`);
    seen.add(name);
  }
  return problems;
}

const bare = (translation) => translation.replace(/\([^()]*\)/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Candidates nobody has judged: two cards of one word class that share a translation, note in
 * brackets aside, in English and in Spanish.
 */
export function unjudgedPairs(data, cards) {
  const judged = new Set([...data.pairs, ...data.notAccepted].map(({ a, b }) => key(a, b)));
  const byEnglish = new Map();
  const found = new Set();
  for (const card of cards.values()) {
    const spanish = new Set(card.translations.es.map(bare));
    for (const english of new Set(card.translations.en.map(bare))) {
      const group = `${card.pos} ${english}`;
      for (const other of byEnglish.get(group) ?? []) {
        if (other.translations.es.some((t) => spanish.has(bare(t)))) found.add(key(card.id, other.id));
      }
      byEnglish.set(group, [...(byEnglish.get(group) ?? []), card]);
    }
  }
  return [...found].filter((name) => !judged.has(name)).sort();
}

/** A fingerprint of the translations of both cards of a pair, in either order. */
export function judgedWith(x, y) {
  const seen = [x, y].sort((a, b) => a.id.localeCompare(b.id)).map((c) => [c.translations.en, c.translations.es]);
  return createHash("sha256").update(JSON.stringify(seen)).digest("hex").slice(0, 10);
}

/** Listed pairs whose cards were translated differently when they were judged. */
export function changedPairs(data, cards) {
  return [...data.pairs, ...data.notAccepted]
    .filter(({ a, b, judged }) => cards.has(a) && cards.has(b) && judgedWith(cards.get(a), cards.get(b)) !== judged)
    .map(({ a, b }) => key(a, b))
    .sort();
}

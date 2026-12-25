// A preposition, conjunction or particle that a grammar point uses must be in the vocabulary by
// that sublevel: otherwise the learner meets the day's grammar with a word the app counts as
// unknown, and gets no card for it (#141, #207).
import { candidates, tokenize } from "./lemma.mjs";

const FUNCTION_POS = new Set(["prep", "postp", "conj", "particle"]);
// The frequency and forms tables do not hold these, so their part of speech cannot be looked up.
const NOT_IN_TABLES = new Set(["obgleich", "wiewohl"]);
// German inside an explanation stands between single quotes; an apostrophe inside a word is none.
const QUOTED = /(?<!\p{L})'([^']+)'(?!\p{L})/gu;

/** The German a grammar point shows as correct: examples, corrections and quotes in the rule. */
const germanOf = (point) => [
  ...point.examples.map((e) => e.de),
  ...(point.typicalErrors ?? []).map((e) => e.correct),
  ...[...point.explanation.en.matchAll(QUOTED)].map((m) => m[1]),
];

/**
 * `specs` are the sublevels in path order. Returns each function word at its first use before any
 * list has it, with the sublevel that lists it later, if one does.
 */
export function untaughtFunctionWords(specs, data) {
  const listedIn = new Map();
  specs.forEach((spec, n) => {
    for (const v of spec.vocabulary) for (const w of v.lemma.split(/\s+/)) if (!listedIn.has(w)) listedIn.set(w, n);
  });
  const found = new Map();
  specs.forEach((spec, n) => {
    for (const point of spec.grammar) {
      for (const sentence of germanOf(point).flatMap((text) => tokenize(text))) {
        sentence.forEach((token, i) => {
          const words = candidates(token, data, { sentenceInitial: i === 0 });
          const written = token.toLocaleLowerCase("de");
          const isFunction = (w) => NOT_IN_TABLES.has(w) || data.lemmas.get(w)?.pos.some((pos) => FUNCTION_POS.has(pos));
          // A conjunction written in lower case is looked up as written: the tables also file "damit"
          // under "mit". Not so for other function words, which would take "Zeit" for "zeit".
          const conjunction = token === written && data.lemmas.get(written)?.pos.includes("conj");
          const own = conjunction || NOT_IN_TABLES.has(written) ? written : undefined;
          if ((own ? [own] : words).some((w) => listedIn.get(w) <= n)) return;
          const word = own ?? words.find(isFunction);
          if (!word || found.has(word)) return;
          const later = listedIn.get(word);
          found.set(word, { word, sublevel: spec.id, pointId: point.id, listedIn: specs[later]?.id });
        });
      }
    }
  });
  return [...found.values()];
}

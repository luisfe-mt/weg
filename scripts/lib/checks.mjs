// Small pure rules of check-coverage.mjs, split out so they can be unit-tested.
import { coverage } from "./lemma.mjs";

/**
 * How much of a scenario's German situation is taught words. Judged on its own, so that a hard one
 * cannot hide in a sublevel's average. `ok` is false under `minimum`.
 */
export function situationCoverage(scenario, known, data, minimum) {
  // "Frau Wagner" is a name, though the lemma list has Wagner as a word.
  const named = [...scenario.partnerRole.matchAll(/(?:Frau|Herr|Dr\.|Prof\.)\s+(\p{Lu}\p{L}+)/gu)].map((m) => m[1]);
  const c = coverage(scenario.situationDe, new Set([...known, ...named]), data);
  const share = c.knownTokens / c.tokens;
  return { ...c, share, ok: share >= minimum };
}

/** The share of the top-N lemmas a sublevel must hold: its own floor if it has one, else the default. */
export function bandFloor(bands, id) {
  return bands.minShareBySublevel?.[id] ?? bands.minShare;
}

/**
 * A plural is accepted if Wiktionary lists it or data/plural-variants.json lists it for this lemma.
 * The slice is incomplete (it lacks the unchanged plural Rettungswagen), so reviewed additions live in Weg's own file.
 */
export function pluralAccepted(plural, lemma, entry, variants) {
  if (entry?.plurals.includes(plural)) return true;
  return variants.some((v) => v.lemma === lemma && v.plurals.includes(plural));
}

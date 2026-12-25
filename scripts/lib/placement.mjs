// Rules of curriculum/placement/placement.json that its schema cannot express.
import { candidates, coverage, tokenize } from "./lemma.mjs";

export const LEVELS = ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "B2.3", "C1.1", "C1.2"];
const SKILLS = ["reading", "grammar", "vocabulary", "listening"];
export const MIN_ITEMS = 8;

/**
 * Lemmas taught up to the end of `level`: the vocabulary, as check-coverage.mjs collects it, and the
 * words of the grammar examples, which hold the function words no card teaches (ungeachtet).
 */
function knownUpTo(specs, level, data) {
  const known = new Set();
  const addAll = (text) => {
    for (const s of tokenize(text)) for (const w of s) for (const c of [w, ...candidates(w, data, { sentenceInitial: true })]) known.add(c);
  };
  for (const id of LEVELS.slice(0, LEVELS.indexOf(level) + 1)) {
    for (const v of specs.get(id)?.vocabulary ?? []) {
      if (!/\s/.test(v.lemma)) known.add(v.lemma);
      else addAll(v.lemma);
    }
    for (const g of specs.get(id)?.grammar ?? []) for (const e of g.examples) addAll(e.de);
  }
  return known;
}

/**
 * Problems of a placement document. `levels` are the sublevels that must be present: all of them
 * for the real file, none for a fixture, which is still held to the minimum for those it has.
 */
export function placementProblems(doc, { specs, data, levels = [] }) {
  const problems = [];
  const ids = doc.items.map((i) => i.id);
  for (const id of new Set(ids.filter((id, n) => ids.indexOf(id) !== n))) problems.push(`duplicate id ${id}`);
  for (const level of new Set([...levels, ...doc.items.map((i) => i.sublevel)])) {
    const own = doc.items.filter((i) => i.sublevel === level);
    if (own.length < MIN_ITEMS) problems.push(`${level} has ${own.length} items, at least ${MIN_ITEMS} needed`);
    for (const skill of SKILLS) if (!own.some((i) => i.skill === skill)) problems.push(`${level} has no ${skill} item`);
  }
  // A learner must not pass by picking one position. Per sublevel and over the file.
  const groups = [["the file", doc.items], ...LEVELS.map((l) => [l, doc.items.filter((i) => i.sublevel === l)])];
  for (const [name, list] of groups) {
    const positions = list.filter((i) => i.options).map((i) => i.options.indexOf(i.answers[0]));
    if (positions.length < 4) continue;
    for (const p of new Set(positions)) {
      const count = positions.filter((q) => q === p).length;
      if (p >= 0 && count * 2 > positions.length) problems.push(`${name}: option ${p + 1} is the answer in ${count} of ${positions.length} items`);
    }
  }
  const known = new Map(LEVELS.map((l) => [l, knownUpTo(specs, l, data)]));
  for (const item of doc.items) {
    const fail = (message) => problems.push(`${item.id}: ${message}`);
    if (!item.id.startsWith(`pl-${item.sublevel.toLowerCase().replace(".", "-")}-`)) fail(`id does not match sublevel ${item.sublevel}`);
    const spec = specs.get(item.sublevel);
    const taught = [...(spec?.grammar ?? []), ...(spec?.vocabulary ?? [])];
    if (!taught.some((t) => t.id === item.tests)) fail(`${item.tests} is not taught in ${item.sublevel}`);
    if (item.options && item.answers.filter((a) => item.options.includes(a)).length !== 1) fail("exactly one option must be an accepted answer");
    if (item.options && item.answers.some((a) => !item.options.includes(a))) fail("an accepted answer is not among the options");
    if ((item.skill === "grammar" || item.skill === "vocabulary") && !item.prompt.includes("___")) fail("a grammar or vocabulary prompt needs a gap (___)");
    // Unlike a spec (95%), a test item may hold no untaught word at all.
    const german = [item.prompt, item.text, item.script, ...(item.options ?? []), ...item.answers].filter(Boolean);
    const unknown = german.flatMap((t) => coverage(t, known.get(item.sublevel), data).unknown);
    if (unknown.length) fail(`uses words not taught by ${item.sublevel}: ${[...new Set(unknown)].join(", ")}`);
  }
  return problems;
}

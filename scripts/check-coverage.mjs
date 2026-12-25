// Frequency and coverage checks on curriculum/ (ADR 0007). Part of `npm run validate`.
//
// For each sublevel, in path order, with the vocabulary of all earlier ones:
//   1. frequencyRank of every item matches data/lemma/de-frequency.tsv
//   2. noun article and plural agree with Wiktionary where it has them
//   3. no lemma + part of speech is taught twice on the path, and no vocabulary id is used twice
//      (learner progress refers to ids, so v-leben cannot be both Leben and leben)
//   4. the German text of the spec uses taught words: 95% of tokens or more
//   5. the vocabulary so far holds the required share of the most frequent lemmas
//
//   node scripts/check-coverage.mjs            all files, short report
//   node scripts/check-coverage.mjs A2.2 -v    one sublevel's detail: unknown words, missing band lemmas
//   --assume-below 700                         for a writer whose earlier sublevels are not written yet:
//                                              count every lemma ranked above 700 as already taught
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { bandFloor, pluralAccepted } from "./lib/checks.mjs";
import { candidates, coverage, loadLemmaData, rankOf, tokenize, UNRANKED, otherSeparableVerbs } from "./lib/lemma.mjs";
import { untaughtFunctionWords } from "./lib/function-words.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEVELS = ["A1.1", "A1.2", "A2.1", "A2.2", "B1.1", "B1.2", "B2.1", "B2.2", "B2.3", "C1.1", "C1.2"];
const ARTICLE = { m: "der", f: "die", n: "das" };

const args = process.argv.slice(2);
const verbose = args.includes("-v");
const only = args.find((a) => LEVELS.includes(a));

const data = loadLemmaData();
const bands = JSON.parse(readFileSync(path.join(root, "data", "frequency-bands.json"), "utf8"));
const pluralVariants = JSON.parse(readFileSync(path.join(root, "data", "plural-variants.json"), "utf8"));
const errors = [];
const fail = (id, message) => errors.push(`curriculum/${id}.json: ${message}`);

/** The German a learner reads or hears in a spec. Learner turns and anchors are left out: they contain errors on purpose. */
function germanStrings(spec) {
  const out = [];
  const add = (where, text) => text && out.push({ where, text });
  for (const g of spec.grammar) {
    for (const e of g.examples) add(g.id, e.de);
    for (const e of g.typicalErrors) add(g.id, e.correct);
    for (const d of g.drills ?? []) {
      add(g.id, d.prompt);
      for (const a of d.answers) add(g.id, a);
    }
  }
  for (const v of spec.vocabulary) add(v.id, v.example.de);
  for (const s of spec.talkScenarios) {
    add(s.id, s.partnerOpening);
    for (const p of s.usefulPhrases ?? []) add(s.id, p.de);
  }
  for (const t of spec.gate.tasks) {
    add(t.id, t.material?.text);
    for (const i of t.items ?? []) {
      add(t.id, i.question);
      for (const o of i.options ?? []) add(t.id, o);
    }
  }
  for (const w of spec.writeTasks ?? []) {
    add(w.id, w.format);
    add(w.id, w.instructions);
  }
  return out;
}

// Verb cards whose example only looks as if it split a longer verb: id -> reason.
const OWN_VERB_EXCEPTIONS = {};

// Function words a grammar point may use before they are listed: "sublevel:word" -> reason.
const EARLY_FUNCTION_WORDS = {
  "A1.2:weil": "g-conjunctions-und-aber-oder-denn only names it, as a word that comes later",
};
const specs = LEVELS.map((id) => path.join(root, "curriculum", `${id}.json`))
  .filter((file) => existsSync(file))
  .map((file) => JSON.parse(readFileSync(file, "utf8")));
for (const found of untaughtFunctionWords(specs, data)) {
  if (Object.hasOwn(EARLY_FUNCTION_WORDS, `${found.sublevel}:${found.word}`)) continue;
  const where = found.listedIn ? `only ${found.listedIn} lists it` : "no sublevel lists it";
  fail(found.sublevel, `${found.pointId} uses "${found.word}", but ${where}. Add the card by this sublevel, reword the point, or add an entry with its reason to EARLY_FUNCTION_WORDS in scripts/check-coverage.mjs`);
}

const known = new Set(); // lemmas taught so far, plus the words inside taught phrases
const assume = args.indexOf("--assume-below");
if (assume >= 0) for (const [lemma, e] of data.lemmas) if (e.rank < Number(args[assume + 1])) known.add(lemma);
const taught = new Map(); // "lemma|pos" -> sublevel
const vocabIds = new Map(); // id -> sublevel
let printed = false;

for (const id of LEVELS) {
  const file = path.join(root, "curriculum", `${id}.json`);
  if (!existsSync(file)) continue;
  const spec = JSON.parse(readFileSync(file, "utf8"));
  const show = !only || only === id;

  for (const v of spec.vocabulary) {
    const key = `${v.lemma}|${v.pos}`;
    if (taught.has(key)) fail(id, `${v.id}: ${v.lemma} (${v.pos}) is already taught in ${taught.get(key)}`);
    else taught.set(key, id);
    if (vocabIds.has(v.id) && vocabIds.get(v.id) !== id) fail(id, `${v.id} is already an id in ${vocabIds.get(v.id)}; add the part of speech (${v.id}-${v.pos})`);
    else vocabIds.set(v.id, id);

    // The card teaches the simple verb, so its example must not split a longer one.
    if (v.verb?.separable === false && !Object.hasOwn(OWN_VERB_EXCEPTIONS, v.id)) {
      const other = otherSeparableVerbs(v.example.de, v.lemma.replace(/^sich /, ""), data);
      if (other.length) fail(id, `${v.id}: the example uses ${other.join("/")}, not ${v.lemma}. Reword it, or, if the last word is only an adverb ("Die Musik spielt weiter."), add the id and the reason to OWN_VERB_EXCEPTIONS in scripts/check-coverage.mjs`);
    }

    const words = v.lemma.split(/\s+/);
    if (words.length === 1) {
      known.add(v.lemma);
      const rank = rankOf(v.lemma, data);
      if (v.frequencyRank !== rank) fail(id, `${v.id}: frequencyRank is ${v.frequencyRank}, the list says ${rank}`);
    } else {
      // A phrase teaches its words in that phrase; rank is not checked.
      for (const sentence of tokenize(v.lemma)) for (const w of sentence) for (const c of [w, ...candidates(w, data, { sentenceInitial: true })]) known.add(c);
    }
    if (v.pos === "noun" && !v.pluralOnly) {
      const entry = data.lemmas.get(v.lemma);
      const articles = (entry?.genders ?? []).map((g) => ARTICLE[g]);
      if (articles.length && !articles.includes(v.article)) fail(id, `${v.id}: article ${v.article}, Wiktionary has ${articles.join("/")}`);
      if (entry?.plurals.length && v.plural !== null && !pluralAccepted(v.plural, v.lemma, entry, pluralVariants)) {
        fail(id, `${v.id}: plural ${v.plural}, Wiktionary has ${entry.plurals.join("/")}`);
      }
    }
  }

  // 4. Text coverage.
  let tokens = 0;
  let knownTokens = 0;
  const unknown = new Map();
  const names = new Set();
  for (const { where, text } of germanStrings(spec)) {
    const c = coverage(text, known, data);
    tokens += c.tokens;
    knownTokens += c.knownTokens;
    for (const u of c.unknown) unknown.set(u, [...(unknown.get(u) ?? []), where]);
    for (const n of c.names) names.add(n);
  }
  const share = tokens ? knownTokens / tokens : 1;
  if (share < bands.minTextCoverage) {
    fail(id, `text coverage ${(share * 100).toFixed(1)}% is under ${bands.minTextCoverage * 100}% (run: node scripts/check-coverage.mjs ${id} -v)`);
  }

  // The partner card's situation is read by the learner too, so each one is judged on its own:
  // a hard one must not hide in the average above.
  for (const s of spec.talkScenarios) {
    if (!s.situationDe) continue;
    // "Frau Wagner" is a name, though the lemma list has Wagner as a word.
    const named = [...s.partnerRole.matchAll(/(?:Frau|Herr|Dr\.|Prof\.)\s+(\p{Lu}\p{L}+)/gu)].map((m) => m[1]);
    const c = coverage(s.situationDe, new Set([...known, ...named]), data);
    const covered = c.knownTokens / c.tokens;
    if (show && verbose) console.log(`  ${s.id} situationDe: ${(covered * 100).toFixed(1)}% of ${c.tokens}; unknown: ${c.unknown.join(", ") || "none"}; names: ${c.names.join(", ") || "none"}`);
    if (covered < bands.minTextCoverage) {
      fail(id, `${s.id}: situationDe has ${(covered * 100).toFixed(1)}% taught words (${c.unknown.join(", ")}), under ${bands.minTextCoverage * 100}%`);
    }
  }

  // 5. Frequency floor.
  const top = bands.topRank[id];
  const missing = [];
  if (top) for (const [lemma, e] of data.lemmas) if (e.rank <= top && !known.has(lemma)) missing.push(lemma);
  const bandShare = top ? 1 - missing.length / top : 1;
  const floor = bandFloor(bands, id);
  if (bandShare < floor) {
    fail(id, `only ${(bandShare * 100).toFixed(1)}% of the top ${top} lemmas are taught by the end of ${id}; ${Math.round(floor * 100)}% required`);
  }

  if (show) {
    printed = true;
    console.log(
      `${id}: ${spec.vocabulary.length} words (${taught.size} so far) · text coverage ${(share * 100).toFixed(1)}% of ${tokens} tokens` +
        (top ? ` · top ${top}: ${(bandShare * 100).toFixed(1)}%` : ""),
    );
    if (verbose) {
      const list = [...unknown.entries()].sort((a, b) => b[1].length - a[1].length);
      console.log(`  Untaught words (${list.length}):`);
      for (const [word, where] of list) console.log(`    ${word}  ×${where.length}  ${[...new Set(where)].slice(0, 3).join(", ")}`);
      console.log(`  Taken for names, not counted (check for untaught compounds): ${[...names].sort().join(", ") || "none"}`);
      console.log(`  Top-${top} lemmas not taught yet (${missing.length}): ${missing.join(", ")}`);
      console.log(`  Unranked items (rank ${UNRANKED}): ${spec.vocabulary.filter((v) => v.frequencyRank === UNRANKED).map((v) => v.lemma).join(", ") || "none"}`);
    }
  }
}

if (!printed) console.log("Coverage: no curriculum files to check.");
if (errors.length) {
  console.error(`\n${errors.length} coverage problem(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log("Coverage checks passed.");

// Rules of the word lookup's sentence set (data/lookup-set/, #101): what every entry must say
// about where its base word was checked. The sources are not read here.
import { tokenize } from "./lemma.mjs";

export const STATUS = "Checked against published sources by agents, not by a German teacher.";
const CLASSES = ["confirmed", "one source", "rule only", "sources differ"];
const KINDS = ["morphy", "treebank"];
/** A link stays what it was only if it names a commit. */
const PINNED = /^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[0-9a-f]{40}\//;

/** What is wrong with the two files, one line each; empty when nothing is. */
export function lookupSetProblems(set, sources) {
  const problems = [];
  if (set.status !== STATUS) problems.push(`sentences: status must be "${STATUS}"`);
  if (sources.status !== STATUS) problems.push(`sources: status must be "${STATUS}"`);
  for (const [name, file] of Object.entries(sources.files)) {
    if (!PINNED.test(file.url)) problems.push(`file ${name}: the link must name a commit`);
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) problems.push(`file ${name}: no sha256`);
  }

  const ids = new Set();
  const keys = new Set();
  for (const sentence of set.sentences) {
    if (ids.has(sentence.id)) problems.push(`${sentence.id}: id used twice`);
    ids.add(sentence.id);
    const tokens = tokenize(sentence.text);
    if (tokens.length !== 1 || tokens[0].join(" ") !== sentence.words.map((w) => w.word).join(" ")) {
      problems.push(`${sentence.id}: the words are not those of the one sentence in the text`);
    }
    sentence.words.forEach((word, i) => {
      const key = `${sentence.id}:${i}`;
      keys.add(key);
      if (!word.lemmas?.length) problems.push(`${key}: no base word`);
      else if (word.lemmas.length > 1 && !word.why) problems.push(`${key}: several base words and no reason`);
      problems.push(...entryProblems(sources.entries[key], sources).map((p) => `${key}: ${p}`));
    });
  }
  for (const key of Object.keys(sources.entries)) {
    if (!keys.has(key)) problems.push(`${key}: no such word in the set`);
  }
  return problems;
}

function entryProblems(entry, sources) {
  if (!entry) return ["no entry in sources.json"];
  const problems = [];
  if (!CLASSES.includes(entry.class)) problems.push(`unknown class "${entry.class}"`);
  const linked = KINDS.filter((kind) => entry[kind] !== undefined);
  for (const kind of linked) {
    const files = entry[kind];
    const own = sources.sources[kind].files;
    if (!files.length || files.some((f) => !own.includes(f) || !sources.files[f])) {
      problems.push(`no source link for ${kind}`);
    }
  }
  if (entry.class === "confirmed" && linked.length !== 2) problems.push("confirmed needs a link to both sources");
  if (entry.class === "one source" && linked.length !== 1) problems.push("one source needs a link to exactly one");
  if (entry.class === "rule only" && linked.length !== 0) problems.push("rule only has no source link");
  if (entry.class === "sources differ" && linked.length === 0) problems.push("sources differ needs a source link");
  if (entry.class !== "confirmed" && !entry.why) problems.push("no reason given");
  return problems;
}

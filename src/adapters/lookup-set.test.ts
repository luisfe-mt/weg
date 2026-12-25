// @vitest-environment node
// The app's lookup over the sentence set of data/lookup-set/ (#101, ADR 0007). The set was checked
// against published sources by agents, not by a German teacher. The sources themselves are not
// needed here: scripts/check-lookup-set.mjs checks that every entry names them.
import { beforeAll, describe, expect, it } from "vitest";
import misses from "../../data/lookup-set/misses.json";
import set from "../../data/lookup-set/sentences.json";
import sources from "../../data/lookup-set/sources.json";
import { checkCoverage, type CoverageTables } from "../engine/coverage";
import { createLemmaSource } from "./lemma-tables";

// Measured on the confirmed words (#101): 456 of 457 counted as known to a
// learner who has the base word, 451 of 457 given the right base word when the learner lacks it,
// and 38 counted as known to a learner who knows every base word but theirs. The last is the worst
// case there is, and mostly the lenience ADR 0007 chose. A change to the lookup or to data/lemma/
// may not do worse.
const MIN_REACHED_SHARE = 0.99;
const MIN_NAMED_SHARE = 0.95;
const MAX_WRONGLY_KNOWN = 38;

/** The split verbs, and how many are counted as known to a learner who has the verb. */
const SPLIT_VERBS = 12;
const MIN_SPLIT_REACHED = 12;
const MIN_SPLIT_NAMED = 11;
const CONFIRMED_WORDS = 457;
/** Split verbs still counted as known with only the bare verb: the tables lack zufrieren. */
const MAX_SPLIT_BARE = 1;

type Kind = "missed" | "named wrongly" | "wrongly known";
interface Result {
  key: string;
  word: string;
  class: string;
  /** A separable verb whose prefix stands later in the sentence. */
  split: boolean;
  /** Counted as known to a learner who has only the verb without its prefix. */
  bareEnough: boolean;
  right: boolean;
  namedRight: boolean;
  wronglyKnown: boolean;
}

const entries: Record<string, { class: string }> = sources.entries;

interface Seen {
  known: boolean;
  lemma?: string;
  counted: boolean;
  joinedTo?: number;
}

/** What the lookup says of each word of a sentence. */
function look(text: string, known: ReadonlySet<string>, tables: CoverageTables): Seen[] {
  const seen: Seen[] = [];
  checkCoverage(text, known, tables, undefined, (word) => seen.push(word));
  return seen;
}

let tables: CoverageTables;
const results: Result[] = [];

beforeAll(async () => {
  tables = await createLemmaSource().load();
  const everything = [...tables.lemmas.keys()];
  for (const sentence of set.sentences) {
    const words: { word: string; lemmas: string[]; kind?: string }[] = sentence.words;
    const nothing = look(sentence.text, new Set(), tables);
    expect(nothing).toHaveLength(words.length);
    words.forEach((entry, i) => {
      const key = `${sentence.id}:${i}`;
      const own = look(sentence.text, new Set(entry.lemmas), tables)[i]!;
      const others = new Set(everything.filter((lemma) => !entry.lemmas.includes(lemma)));
      const later = words.slice(i + 1).map((w) => w.word.toLowerCase());
      const bare = entry.lemmas.flatMap((l) => later.filter((p) => l.startsWith(p)).map((p) => l.slice(p.length)));
      // A prefix is not counted: right only if it went to a split verb of the set that holds it.
      const to = nothing[i]!.joinedTo;
      const verb = to === undefined ? undefined : words[to];
      const goneRight = verb?.kind === "split" && verb.lemmas.some((l) => l.startsWith(entry.word));
      const nameOut = entry.kind === "name" && !own.counted;
      results.push({
        key,
        word: entry.word,
        class: entries[key]!.class,
        split: entry.kind === "split",
        bareEnough: entry.kind === "split" && look(sentence.text, new Set(bare), tables)[i]!.known,
        right: to === undefined ? own.known || nameOut : goneRight,
        namedRight:
          to !== undefined
            ? goneRight
            : nothing[i]!.counted
              ? entry.lemmas.includes(nothing[i]!.lemma!)
              : entry.kind === "name",
        wronglyKnown: look(sentence.text, others, tables)[i]!.known,
      });
    });
  }
}, 120_000);

const measured = (name: string) => results.filter((r) => r.class === name);

describe("the word lookup on the sentence set", () => {
  it("reports the numbers for each class", () => {
    const share = (of: Result[], passes: (r: Result) => boolean) => `${of.filter(passes).length} of ${of.length}`;
    for (const name of ["confirmed", "one source", "rule only", "sources differ"]) {
      const of = measured(name);
      console.info(
        `${name}: reached ${share(of, (r) => r.right)}, named ${share(of, (r) => r.namedRight)}, ` +
          `wrongly known ${share(of, (r) => r.wronglyKnown)}`,
      );
    }
  });

  // Pinned, so that a miss cannot be hidden by moving its word to another class.
  it("measures every confirmed word of the set", () => {
    expect(measured("confirmed")).toHaveLength(CONFIRMED_WORDS);
  });

  // No split verb is "confirmed", as no source names one, so the thresholds below never see them.
  it("joins a split verb to its prefix as often as measured", () => {
    const split = results.filter((r) => r.split);
    expect(split).toHaveLength(SPLIT_VERBS);
    expect(split.filter((r) => r.right).length).toBeGreaterThanOrEqual(MIN_SPLIT_REACHED);
    expect(split.filter((r) => r.namedRight).length).toBeGreaterThanOrEqual(MIN_SPLIT_NAMED);
    expect(split.filter((r) => r.bareEnough).length).toBeLessThanOrEqual(MAX_SPLIT_BARE);
  });

  it("reaches the base word of the confirmed words often enough", () => {
    const confirmed = measured("confirmed");
    expect(confirmed.filter((r) => r.right).length / confirmed.length).toBeGreaterThanOrEqual(MIN_REACHED_SHARE);
  });

  it("gives the right base word for an unknown confirmed word often enough", () => {
    const confirmed = measured("confirmed");
    expect(confirmed.filter((r) => r.namedRight).length / confirmed.length).toBeGreaterThanOrEqual(MIN_NAMED_SHARE);
  });

  it("counts no more confirmed words as known by mistake than measured", () => {
    expect(measured("confirmed").filter((r) => r.wronglyKnown).length).toBeLessThanOrEqual(MAX_WRONGLY_KNOWN);
  });

  // "sources differ" is left out: there is no agreed answer to hold the lookup to.
  it("has a cause written down for every wrong result, and no other", () => {
    const wrong = results
      .filter((r) => r.class !== "sources differ")
      .flatMap((r) => [
        ...(r.right ? [] : [`${r.key} ${r.word} ${"missed" satisfies Kind}`]),
        ...(r.namedRight ? [] : [`${r.key} ${r.word} ${"named wrongly" satisfies Kind}`]),
        ...(r.wronglyKnown ? [`${r.key} ${r.word} ${"wrongly known" satisfies Kind}`] : []),
      ]);
    const listed = misses.causes.flatMap((c) => c.results);
    expect(wrong.sort()).toEqual(listed.sort());
  });
});

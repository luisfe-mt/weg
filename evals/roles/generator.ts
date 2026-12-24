// Generator: share of requests that end in a text the learner would be shown. The request, the word
// list, the tries and the checks are the app's own (src/engine/text-request.ts).
// gold/leveled_texts.jsonl gives each case its sublevel and, where the sublevel has them, its theme
// and grammar; never its text. Text type and length are the app's. The bar is 90%.
import { parseNames, textRequest, wordsIn, writeText } from "../../src/engine/text-request.ts";
import { checkCoverage } from "../../src/engine/coverage.ts";
import { sanitizeAiText } from "../../src/lib/sanitize.ts";
import { LEVELS, gold, lemmas, root, sample, type GoldText, type Spec } from "../lib/data.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pct } from "./coach.ts";
import type { RoleContext, RoleResult } from "./types.ts";

// The app's code check refuses every other text, so a learner never sees one; the bar measures
// how often generation succeeds.
export const GENERATOR_BAR = 0.9;

/** The sublevel a gold text belongs to: its own, else the latest sublevel that teaches one of its features. */
function sublevelOf(t: GoldText, specs: Map<string, Spec>): string {
  if (t.sublevel) return t.sublevel;
  let best = LEVELS.findIndex((l) => l.startsWith(t.level));
  for (const [i, id] of LEVELS.entries()) {
    if (specs.get(id)?.grammar.some((g) => t.features.includes(g.id)) && i > best) best = i;
  }
  return LEVELS[Math.max(best, 0)]!;
}

/**
 * The vocabulary of every sublevel up to this one: what the app holds for a learner who knows it
 * all. No more base words than that, or the eval would ask for and accept what the app does not.
 */
const taughtThrough = (sublevel: string, specs: Map<string, Spec>): string[] =>
  LEVELS.slice(0, LEVELS.findIndex((id) => id === sublevel) + 1).flatMap(
    (id) => specs.get(id)?.vocabulary.map((v) => v.lemma) ?? [],
  );

export async function runGenerator(ctx: RoleContext): Promise<RoleResult> {
  const all = gold.texts();
  const items = sample(all, ctx.sample);
  const data = lemmas();
  const names = parseNames(readFileSync(path.join(root, "data", "names", "de-names.tsv"), "utf8"));
  const records: unknown[] = [];
  const failures: string[] = [];
  let passFirst = 0;
  let passed = 0;
  let invalid = 0;
  let done = 0;

  await Promise.all(
    items.map(async (t) => {
      const sublevel = sublevelOf(t, ctx.specs);
      const spec = ctx.specs.get(sublevel)!;
      // The app asks for one theme and one grammar point of the sublevel, by their German titles. A
      // case without one of its own gets it by its place in the whole bank, so that a sample asks
      // what the full run asks and the full run finds the sample's replies in the cache.
      const inTurn = <T>(list: T[]) => list[all.indexOf(t) % list.length]!;
      const theme = spec.themes.find((candidate) => candidate.id === t.theme) ?? inTurn(spec.themes);
      const point = spec.grammar.find((g) => t.features.includes(g.id)) ?? inTurn(spec.grammar);
      const task = textRequest({
        sublevel,
        cefrLevel: spec.cefrLevel,
        theme: theme.title.de,
        grammar: [{ id: point.id, title: point.title.de }],
        known: taughtThrough(sublevel, ctx.specs),
        sublevelWords: spec.vocabulary.map((v) => v.lemma),
        newLemmas: [],
      });

      const drafts: Array<{ share: number; length: number; unknown: string[]; text: string }> = [];
      const measure = { known: task.known, tables: data, names };
      const written = await writeText(task.request, measure, async (request, attempt) => {
        const reply = await ctx.client.chatJson(
          [
            { role: "system", content: ctx.prompt.system },
            { role: "user", content: JSON.stringify(request) },
          ],
          3000,
          // What the app's gateway accepts.
          (o) => [o.title, o.text].every((value) => sanitizeAiText(value).trim() !== ""),
          // The app asks the model again even when the request is the same, so the cache must not answer.
          attempt,
        );
        if (!reply) return undefined;
        const output = { title: sanitizeAiText(reply.title), text: sanitizeAiText(reply.text) };
        const result = checkCoverage(output.text, task.known, data, names);
        drafts.push({ share: result.knownShare, length: wordsIn(output.text), unknown: result.unknown.map((u) => u.lemma), text: output.text });
        return { output };
      });
      if (!drafts.length) invalid++;
      if (written) {
        passed++;
        if (drafts.length === 1) passFirst++;
      } else {
        const tries = drafts.map((d) => `${pct(d.share)} of ${d.length} words`).join(", ") || "no text";
        failures.push(`${t.id} (${sublevel}, asked ${task.request.words}): ${tries}; unknown: ${drafts.at(-1)?.unknown.slice(0, 8).join(", ") ?? ""}`);
      }
      records.push({ id: t.id, sublevel, pass: !!written, tries: drafts });
      if (++done % 10 === 0) ctx.log(`generator ${done}/${items.length}`);
    }),
  );

  const score = items.length ? passed / items.length : 0;
  return {
    role: "generator",
    metric: "texts the app would show (up to 3 tries)",
    score,
    bar: GENERATOR_BAR,
    pass: score >= GENERATOR_BAR,
    items: items.length,
    invalid,
    extra: { "first attempt": pct(passFirst / items.length) },
    failures: failures.sort().slice(0, 10),
    records: records.sort((a, b) => String((a as { id: string }).id).localeCompare(String((b as { id: string }).id))),
  };
}

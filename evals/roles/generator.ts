// Generator: share of requests that end in a text the learner would be shown. The request, the word
// list, the tries and the checks are the app's own (src/engine/text-request.ts).
// The learner is on the first day of the sublevel, where a text is hardest to write: they know the
// earlier sublevels, meet their first new words today and have the closed-class words.
// gold/leveled_texts.jsonl gives each case its sublevel and, where the sublevel has them, its theme
// and grammar; never its text. Text type and length are the app's. The bar is 90%.
import type { Sublevel } from "../../src/content/types.ts";
import { wordsBefore } from "../../src/engine/known.ts";
import { newCardsForToday, todaysNewLemmas } from "../../src/engine/scheduler.ts";
import { parseNames, textRequest, wordsIn, writeText } from "../../src/engine/text-request.ts";
import type { Clock } from "../../src/ports/clock.ts";
import { checkCoverage } from "../../src/engine/coverage.ts";
import { sanitizeAiText } from "../../src/lib/sanitize.ts";
import { LEVELS, curriculum, gold, lemmas, root, sample, type GoldText, type Spec } from "../lib/data.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { RequestTooLarge } from "../lib/client.ts";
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

// A new card takes its due date from the clock; nothing of it reaches the request.
const clock: Clock = {
  now: () => new Date("2026-01-15T09:00:00.000Z"),
  localDay: () => ({ key: "2026-01-15", utcOffsetMinutes: 60 }),
};

/**
 * The words the app would hold for this learner, and today's new ones, picked by the app's own code.
 * At the end of the sublevel, asked for information only, every word of it is learned.
 */
function learnerIn(sublevel: Sublevel, sublevels: readonly Sublevel[], atEnd: boolean) {
  const before = wordsBefore(sublevel, sublevels);
  if (atEnd) return { learned: [...before, ...sublevel.vocabulary.map((v) => v.lemma)], newLemmas: [] };
  const cards = newCardsForToday(sublevel, [], new Set(before), clock, []);
  return { learned: before, newLemmas: todaysNewLemmas(cards, [], clock) };
}

export async function runGenerator(ctx: RoleContext): Promise<RoleResult> {
  const all = gold.texts();
  const items = sample(all, ctx.sample);
  const data = lemmas();
  const sublevels = curriculum(ctx.specs);
  const atEnd = ctx.learnerAtEnd ?? false;
  const names = parseNames(readFileSync(path.join(root, "data", "names", "de-names.tsv"), "utf8"));
  const records: unknown[] = [];
  const failures: string[] = [];
  let passFirst = 0;
  let passed = 0;
  let passedOneRepair = 0;
  let tooLarge = 0;
  let invalid = 0;
  let done = 0;

  await Promise.all(
    items.map(async (t) => {
      const id = sublevelOf(t, ctx.specs);
      const sublevel = sublevels.find((s) => s.id === id)!;
      // The app asks for one theme and one grammar point of the sublevel, by their German titles. A
      // case without one of its own gets it by its place in the whole bank, so that a sample asks
      // what the full run asks and the full run finds the sample's replies in the cache.
      const inTurn = <T>(list: T[]) => list[all.indexOf(t) % list.length]!;
      const theme = sublevel.themes.find((candidate) => candidate.id === t.theme) ?? inTurn(sublevel.themes);
      const point = sublevel.grammar.find((g) => t.features.includes(g.id)) ?? inTurn(sublevel.grammar);
      const task = textRequest({
        sublevel,
        earlierSublevels: sublevels.filter((s) => s.order < sublevel.order),
        theme,
        grammar: point,
        ...learnerIn(sublevel, sublevels, atEnd),
        tables: data,
      });

      const drafts: Array<{ share: number; length: number; unknown: string[]; text: string }> = [];
      let refused = false;
      const measure = { readable: task.readable, tables: data, names };
      const written = await writeText(task.request, measure, async (request, attempt) => {
        let reply: Record<string, unknown> | undefined;
        try {
          reply = await ctx.client.chatJson(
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
        } catch (error) {
          // Any other error, the daily cap too, stops the run.
          if (!(error instanceof RequestTooLarge)) throw error;
          refused = true;
        }
        if (!reply) return undefined;
        const output = { title: sanitizeAiText(reply.title), text: sanitizeAiText(reply.text) };
        const result = checkCoverage(output.text, task.readable, data, names);
        drafts.push({ share: result.knownShare, length: wordsIn(output.text), unknown: result.unknown.map((u) => u.lemma), text: output.text });
        return { output };
      });
      if (refused) tooLarge++;
      else if (!drafts.length) invalid++;
      if (written) {
        passed++;
        // North star section 7 counts one repair; the app tries twice more (#92).
        if (drafts.length <= 2) passedOneRepair++;
        if (drafts.length === 1) passFirst++;
      } else {
        const tries = drafts.map((d) => `${pct(d.share)} of ${d.length} words`).join(", ") || "no text";
        const why = refused ? "request too large; " : "";
        failures.push(`${t.id} (${id}, asked ${task.request.words}): ${why}${tries}; unknown: ${drafts.at(-1)?.unknown.slice(0, 8).join(", ") ?? ""}`);
      }
      records.push({ id: t.id, sublevel: id, pass: !!written, failed: refused ? "request too large" : undefined, tries: drafts });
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
    extra: {
      "first attempt": pct(passFirst / items.length),
      "after one repair, for information": pct(passedOneRepair / items.length),
      ...(tooLarge > 0 && { "request too large": String(tooLarge) }),
    },
    ...(atEnd && { learnerAtEnd: true }),
    failures: failures.sort().slice(0, 10),
    records: records.sort((a, b) => String((a as { id: string }).id).localeCompare(String((b as { id: string }).id))),
  };
}

// The write block's check, for a transcript: the recogniser chose the spelling and the punctuation,
// so neither is the learner's mistake. A word LanguageTool does not know ("gegeht") may be one,
// so it is kept, as unsure. Pronunciation is not judged at all.
import type { Sublevel } from "@/content/types";
import type { AiGateway, CoachOutput, L1 } from "@/ports/ai-gateway";
import { TEXT } from "./messages";
import { checkText, type Check } from "../session/write/check";
import type { Services } from "../session/types";

const WRITTEN_TAGS = new Set(["spelling", "punctuation"]);
// CONFUSED_WORDS is "das" for "dass" and the like, which sound the same.
const WRITTEN_CATEGORIES = new Set([
  "CASING",
  "COMPOUNDING",
  "CONFUSED_WORDS",
  "PUNCTUATION",
  "HILFESTELLUNG_KOMMASETZUNG",
]);

export async function checkSpoken(
  text: string,
  context: { services: Services; sublevel: Sublevel; l1: L1 },
  signal: AbortSignal,
  /** Words of the scenario's own German. "Demir" is one the checker need not know. */
  scenarioWords: ReadonlySet<string> = new Set(),
): Promise<Check> {
  const { services } = context;
  // Left out before the engine picks the three to show, so that they take none of the places.
  const complete = (async (...args: Parameters<AiGateway["complete"]>) => {
    const done = await services.ai.complete(...args);
    const { errors } = done.output as CoachOutput;
    return { ...done, output: { errors: errors.filter((e) => !WRITTEN_TAGS.has(e.tag)) } };
  }) as AiGateway["complete"];
  const spoken: Services = {
    ...services,
    ai: { ...services.ai, complete },
    grammarCheck: {
      check: async (checked) =>
        (await services.grammarCheck.check(checked)).filter(
          (m) =>
            !WRITTEN_CATEGORIES.has(m.categoryId) &&
            // Left out here, so that a name takes none of the three places.
            !(m.categoryId === "TYPOS" && scenarioWords.has(checked.slice(m.offset, m.offset + m.length))),
        ),
    },
  };
  const check = await checkText(text, { ...context, services: spoken }, signal);
  if (check.result.kind !== "feedback") return check;
  // The only spelling items left are LanguageTool's unknown words. No fix is offered for them: its
  // first suggestion can be an unrelated word, for a name for instance.
  const shown = check.result.shown.map((item) =>
    item.tag === "spelling"
      ? { ...item, right: undefined, hint: TEXT.misheardHint[context.l1], rule: TEXT.misheardRule[context.l1] }
      : item,
  );
  return { ...check, result: { ...check.result, shown } };
}

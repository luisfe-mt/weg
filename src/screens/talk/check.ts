// The write block's check, for a transcript: the recogniser chose the spelling and the punctuation,
// so neither is the learner's mistake. Pronunciation is not judged at all.
import type { Sublevel } from "@/content/types";
import type { AiGateway, CoachOutput, L1 } from "@/ports/ai-gateway";
import { checkText, type Check } from "../session/write/check";
import type { Services } from "../session/types";

const WRITTEN_TAGS = new Set(["spelling", "punctuation"]);
const WRITTEN_CATEGORIES = new Set(["TYPOS", "CASING", "COMPOUNDING", "PUNCTUATION", "HILFESTELLUNG_KOMMASETZUNG"]);

export function checkSpoken(
  text: string,
  context: { services: Services; sublevel: Sublevel; l1: L1 },
  signal: AbortSignal,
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
        (await services.grammarCheck.check(checked)).filter((m) => !WRITTEN_CATEGORIES.has(m.categoryId)),
    },
  };
  return checkText(text, { ...context, services: spoken }, signal);
}

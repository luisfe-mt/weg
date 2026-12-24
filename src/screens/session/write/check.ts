// Sends one text to both checkers and hands their answers to the engine. Nothing about what is
// shown or logged is decided here: that is mergeCorrections.
import { mergeCorrections, type Correction, type CorrectionResult } from "@/engine/correction";
import type { L1 } from "@/ports/ai-gateway";
import type { Attempt } from "@/ports/attempt-store";
import type { Sublevel } from "@/content/types";
import { failureOf } from "../../provider-problem";
import type { Services } from "../types";
import type { CoachFailure } from "./messages";

export interface Check {
  result: CorrectionResult;
  /** Set when the Coach gave no answer. */
  coachFailure?: CoachFailure;
  toolFailed: boolean;
}

/** `text` must be in NFC and be the very text on screen: both checkers count positions in it. */
export async function checkText(
  text: string,
  { services, sublevel, l1 }: { services: Services; sublevel: Sublevel; l1: L1 },
  signal: AbortSignal,
): Promise<Check> {
  const unchecked = (coachFailure: CoachFailure): Check => ({
    result: { kind: "no-feedback" },
    coachFailure,
    toolFailed: true,
  });
  // The gateway refuses in offline mode too, but the grammar check does not read the setting.
  // When in doubt, nothing leaves the laptop.
  let offline: boolean | undefined;
  try {
    offline = await services.settings.get("offlineMode");
  } catch {
    return unchecked("settings");
  }
  if (offline) return unchecked("offline");
  signal.throwIfAborted();

  const input = { level: sublevel.cefrLevel, sublevel: sublevel.id, l1, lang: l1, text };
  const [coach, tool] = await Promise.allSettled([
    (async () => services.ai.complete("coach", input, { signal }))(),
    (async () => services.grammarCheck.check(text))(),
  ]);
  return {
    result: mergeCorrections(
      text,
      coach.status === "fulfilled" ? coach.value.output.errors : undefined,
      tool.status === "fulfilled" ? tool.value : undefined,
      { lang: l1, sublevelId: sublevel.id, clock: services.clock },
    ),
    ...(coach.status === "rejected" && { coachFailure: failureOf(coach.reason) ?? "failed" }),
    toolFailed: tool.status === "rejected",
  };
}

/**
 * What the attempt store keeps of a check: null when neither checker answered, and when the only thing
 * reported cannot be shown, because an empty list means "nothing wrong" there.
 */
export function storedFeedback(result: CorrectionResult): Attempt["feedback"] {
  if (result.kind === "no-feedback" || (result.shown.length === 0 && result.unplaced > 0)) return null;
  return {
    corrections: result.shown.map(({ wrong, right, hint, rule, tag, status }: Correction) => ({
      wrong,
      // The port needs a string; LanguageTool may offer none, so the words stay as they are.
      right: right ?? wrong,
      hint,
      rule,
      // "grammar" is LanguageTool's and is not one of our tags.
      ...(tag !== "grammar" && { tag }),
      sure: status === "sure",
    })),
    moreCount: result.more,
  };
}

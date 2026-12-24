// Gets the reading block its text. The engine (getTodaysText) decides which text may be shown; this
// only gathers what it needs, keeps to one text a day and notes why no new one was made.
import { listSublevels } from "@/content/curriculum";
import type { CefrLevel, GrammarPoint, Sublevel, VocabularyItem } from "@/content/types";
import { getTodaysText, type TodaysText } from "@/engine/reading";
import { todaysNewLemmas } from "@/engine/scheduler";
import type { AiGateway } from "@/ports/ai-gateway";
import type { LemmaTables } from "@/ports/lemma-source";
import type { SessionPlan } from "@/ports/session";
import type { Services } from "../types";
import { failureOf, type Failure } from "../../provider-problem";

/** About the middle length of the texts the Generator's eval score was measured on, per level. */
export const TEXT_WORDS: Record<CefrLevel, number> = { A1: 50, A2: 80, B1: 110, B2: 120, C1: 125 };
const TEXT_TYPE = "description";

export interface Reading {
  result: TodaysText;
  tables: LemmaTables;
  /** Of today's sublevel first, then of the earlier ones: the words that have a meaning. */
  vocabulary: VocabularyItem[];
  /** The local day the shown text was made, when that was before today. */
  olderDay?: string;
  /**
   * Why there is no text of today: the AI failed, no draft passed its checks, or the one made
   * today no longer passes. Absent when the block kept an earlier text for its unsaved summary.
   */
  why?: Failure | "too-hard" | "stale";
}

export interface ReadingRequest {
  services: Services;
  sublevel: Sublevel;
  plan: SessionPlan;
  grammar: GrammarPoint;
}

interface Options {
  /** The learner asked for a new text. */
  fresh: boolean;
  /** Whether an unsaved summary belongs to this text. */
  hasDraft(textId: string): boolean;
}

export async function loadReading(
  request: ReadingRequest,
  { fresh, hasDraft }: Options,
  signal: AbortSignal,
): Promise<Reading> {
  const { services, sublevel, plan, grammar } = request;
  const theme = sublevel.themes.find((t) => t.id === plan.themeId);
  if (!theme) throw new Error(`${sublevel.id} has no theme "${plan.themeId}"`);
  const earlier = listSublevels().filter((s) => s.order < sublevel.order);

  const [tables, stored, offline, cards, reviews] = await Promise.all([
    services.lemmas.load(),
    services.texts.list({ sublevelId: sublevel.id }),
    services.settings.get("offlineMode"),
    services.cards.all(),
    services.reviews.list(),
  ]);
  const dayOf = (createdAt: string) => services.clock.localDay(new Date(createdAt)).key;

  let failure: Failure | undefined;
  let asked = false;
  const read = (ask: boolean) => {
    const ai: AiGateway = {
      complete: async (role, input, opts) => {
        // Refusing makes the engine go to the stored texts.
        if (!ask) throw new Error("no new text wanted");
        asked = true;
        try {
          // Offline mode means nothing leaves the laptop.
          if (offline) throw Object.assign(new Error("offline mode is on"), { kind: "offline" });
          return await services.ai.complete(role, input, opts);
        } catch (error) {
          failure = failureOf(error) ?? "provider-fault";
          throw error;
        }
      },
      transcribe: (recording, opts) => services.ai.transcribe(recording, opts),
    };
    return getTodaysText(
      {
        sublevel,
        earlierSublevels: earlier,
        theme,
        grammar,
        newLemmas: todaysNewLemmas(cards, reviews, services.clock),
        textType: TEXT_TYPE,
        words: TEXT_WORDS[sublevel.cefrLevel],
        signal,
      },
      { ai, lemmas: { load: async () => tables }, known: services.known, texts: services.texts, clock: services.clock },
    );
  };

  /** The day the text was made, if it is one made before today. A new one is not in `stored`. */
  const olderDayOf = (result: TodaysText) => {
    const shown = result.kind === "text" ? stored.find((t) => t.id === result.textId) : undefined;
    const made = shown && dayOf(shown.createdAt);
    return made && made < plan.day ? made : undefined;
  };

  // The stored texts first: asking the provider comes second, and only when it is wanted.
  let result = await read(false);
  // An unsaved summary keeps the text it is about.
  const kept = result.kind === "text" && hasDraft(result.textId);
  const usable = kept || (result.kind === "text" && !olderDayOf(result));
  // Reading, shadowing and retelling use one text a day, so a second one is not asked for. But
  // today's may no longer pass, and then the learner can ask for another.
  const madeToday = stored.some((text) => dayOf(text.createdAt) >= plan.day);
  if (!usable && (fresh || !madeToday)) result = await read(true);

  return {
    result,
    tables,
    vocabulary: [sublevel, ...earlier].flatMap((s) => s.vocabulary),
    olderDay: olderDayOf(result),
    why: asked ? (failure ?? "too-hard") : kept ? undefined : "stale",
  };
}

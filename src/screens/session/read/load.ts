// Gets the reading block its text. The engine (getTodaysText) decides which text may be shown; this
// only gathers what it needs, keeps to one text a day and notes why no new one was made.
import { listSublevels } from "@/content/curriculum";
import type { CefrLevel, GrammarPoint, Sublevel } from "@/content/types";
import { getTodaysText, type TodaysText } from "@/engine/reading";
import type { AiError, AiFailureKind, AiGateway } from "@/ports/ai-gateway";
import type { LemmaTables } from "@/ports/lemma-source";
import type { SessionPlan } from "@/ports/session";
import type { Services } from "../types";

/** About the middle length of the texts the Generator's eval score was measured on, per level. */
export const TEXT_WORDS: Record<CefrLevel, number> = { A1: 50, A2: 80, B1: 110, B2: 120, C1: 125 };
const TEXT_TYPE = "description";

export interface Reading {
  result: TodaysText;
  tables: LemmaTables;
  /** The local day the shown text was made, when that was before today. */
  olderDay?: string;
  /** Why the AI made no new text. Absent when it replied, or a text from today was there. */
  failure?: AiFailureKind;
}

export interface ReadingRequest {
  services: Services;
  sublevel: Sublevel;
  plan: SessionPlan;
  grammar: GrammarPoint;
}

/** Today's new words: cards not answered yet, and those answered for the first time today. */
async function newLemmas({ cards, reviews }: Services, day: string): Promise<string[]> {
  const [all, log] = await Promise.all([cards.all(), reviews.list()]);
  const startedToday = new Set(log.filter((r) => r.previousState === "new" && r.day === day).map((r) => r.itemId));
  return all.filter((c) => !c.suspended && (c.state === "new" || startedToday.has(c.itemId))).map((c) => c.lemma);
}

export async function loadReading(request: ReadingRequest, signal: AbortSignal): Promise<Reading> {
  const { services, sublevel, plan, grammar } = request;
  const theme = sublevel.themes.find((t) => t.id === plan.themeId);
  if (!theme) throw new Error(`${sublevel.id} has no theme "${plan.themeId}"`);

  const [tables, stored, offline, lemmas] = await Promise.all([
    services.lemmas.load(),
    services.texts.list({ sublevelId: sublevel.id }),
    services.settings.get("offlineMode"),
    newLemmas(services, plan.day),
  ]);
  const dayOf = (createdAt: string) => services.clock.localDay(new Date(createdAt)).key;
  // Reading, shadowing and retelling use one text a day, so a second one is never asked for.
  const madeToday = stored.some((text) => dayOf(text.createdAt) >= plan.day);

  let failure: AiFailureKind | undefined;
  const ai: AiGateway = {
    complete: async (role, input, opts) => {
      // Refusing here makes the engine go to the stored texts.
      if (madeToday) throw new Error("today's text exists");
      try {
        // Offline mode means nothing leaves the laptop.
        if (offline) throw Object.assign(new Error("offline mode is on"), { kind: "offline" });
        return await services.ai.complete(role, input, opts);
      } catch (error) {
        failure = (error as Partial<AiError>).kind ?? "network";
        throw error;
      }
    },
    transcribe: (recording, opts) => services.ai.transcribe(recording, opts),
  };

  const result = await getTodaysText(
    {
      sublevel,
      earlierSublevels: listSublevels().filter((s) => s.order < sublevel.order),
      theme,
      grammar,
      newLemmas: lemmas,
      textType: TEXT_TYPE,
      words: TEXT_WORDS[sublevel.cefrLevel],
      signal,
    },
    { ai, lemmas: { load: async () => tables }, known: services.known, texts: services.texts, clock: services.clock },
  );

  const shown = result.kind === "text" ? stored.find((t) => t.id === result.textId) : undefined;
  const made = shown && dayOf(shown.createdAt);
  return { result, tables, failure, olderDay: made && made < plan.day ? made : undefined };
}

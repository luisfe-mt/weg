// Gathers what today's lesson is made from. What it is made into is the engine's decision.
import { listSublevels } from "@/content/curriculum";
import { updateKnownWords } from "@/engine/known";
import { currentSublevel, todaysLesson } from "@/engine/lesson";
import { record, SaveLost, settled, takeLost } from "./record";
import { recover } from "./recover";
import type { Lesson, Services } from "./types";

/** The stored sublevel is damaged. Choosing it again in Placement repairs it. */
export class SublevelUnreadable extends Error {
  override name = "SublevelUnreadable";
}

export async function loadLesson(services: Services): Promise<Lesson> {
  const { settings, ledger, attempts, known, cards, clock } = services;
  // What the last session wrote must be in before it is read.
  await settled(services);
  // Said once; the next try reads what is there.
  if (takeLost(services)) throw new SaveLost();
  const sublevels = listSublevels();
  const storedId = await settings.get("currentSublevelId").catch((e: unknown) => {
    // Told apart by name, so that no screen has to import an adapter.
    throw e instanceof Error && e.name === "MalformedRowError" ? new SublevelUnreadable(e.message) : e;
  });
  const sublevel = currentSublevel(sublevels, storedId);
  await record(services, async () => {
    await recover(services);
    await updateKnownWords(sublevel, sublevels, { known, cards });
  }).catch((e: unknown) => {
    takeLost(services);
    throw e;
  });
  const [dailyMinutes, l1, progress, entries, written] = await Promise.all([
    settings.get("dailyMinutes"),
    settings.get("explanationLanguage"),
    settings.get("sessionProgress"),
    ledger.list(),
    attempts.list({ sublevelId: sublevel.id, kind: "writing" }),
  ]);
  const today = todaysLesson({ sublevel, clock, dailyMinutes, ledger: entries, progress, attempts: written });
  return {
    plan: today.plan,
    sublevel,
    grammar: today.grammar,
    earlierGrammar: today.earlierGrammar,
    // Stays the same all day, and so do the drills.
    seed: today.plan.lessonIndex,
    // Decided for now: English until the learner chooses.
    l1: l1 ?? "en",
    shadowLines: today.shadowLines,
    progress: today.progress,
  };
}

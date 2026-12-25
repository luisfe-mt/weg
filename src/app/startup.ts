// What runs once when the app starts. main.tsx calls it and does not wait for it.
import { listSublevels } from "@/content/curriculum";
import { reconcile, versionsChanged, type Reconciliation } from "@/engine/reconcile";
import type { Services } from "@/screens/session/types";

type Needed = Pick<Services, "settings" | "cards" | "errors">;

/**
 * Brings stored learner data up to the content that came with this version of the app. It never
 * fails: what could not be done is tried again at the next start, and until then the app works
 * with the cards as they are. Resolves to what was done, or undefined if there was nothing to do
 * or it failed.
 */
export async function startup(
  { settings, cards, errors }: Needed,
  content: typeof listSublevels = listSublevels,
): Promise<Reconciliation | undefined> {
  try {
    const sublevels = content();
    const seen = (await settings.get("specVersionsSeen")) ?? {};
    if (!versionsChanged(seen, sublevels)) return undefined;
    const actions = reconcile({ seen, sublevels, cards: await cards.all(), errors: await errors.list() });
    const changed = [...actions.suspend, ...actions.restore];
    if (changed.length) await cards.save(changed);
    // Last: stored earlier, an interrupted start would never suspend these cards.
    await settings.set("specVersionsSeen", actions.seen);
    if (actions.removedGrammarIds.length) {
      console.warn("Grammar points no longer in the content:", actions.removedGrammarIds.join(", "));
    }
    return actions;
  } catch (e) {
    console.warn("Could not bring the learner data up to the new content:", e);
    return undefined;
  }
}

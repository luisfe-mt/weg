// Unsaved summaries, so that leaving the session and coming back does not lose one. They are kept
// while the app runs, by the text they are about.
import type { Services } from "../types";

const all = new WeakMap<Services, Map<string, string>>();

export function draftsOf(services: Services): Map<string, string> {
  const drafts = all.get(services) ?? new Map<string, string>();
  all.set(services, drafts);
  return drafts;
}

/** The summary save that was last started and not yet seen to succeed, and what it saves. */
export const sending = new WeakMap<Services, { of: string; write: () => Promise<void> }>();

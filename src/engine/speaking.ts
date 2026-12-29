// Which parts of the speaking block run today (north star, section 6, module 4).
import type { Clock, IsoTime } from "../ports/clock";

export const CONVERSATION_DAYS_A_WEEK = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SpeakingDay {
  /** Today has a reading text to retell. */
  hasText: boolean;
  /** Offline mode is on, or there is no connection. */
  offline: boolean;
  /** When the learner held a conversation before, in any order. */
  conversations: readonly IsoTime[];
}

export interface SpeakingParts {
  /** Always: it works with the lines alone. */
  shadowing: true;
  retell: boolean;
  conversation: boolean;
}

/**
 * A conversation on at most 3 of any 7 days in a row: today is one unless 3 of the 6 days before
 * it were. A day with a conversation stays one, so a reopened session shows the same parts.
 */
export function speakingParts({ hasText, offline, conversations }: SpeakingDay, clock: Clock): SpeakingParts {
  const today = clock.localDay().key;
  // Plain calendar arithmetic on the key, so a change of clocks cannot lose or repeat a day.
  const firstDay = new Date(Date.parse(today) - 6 * DAY_MS).toISOString().slice(0, 10);
  const days = new Set(
    conversations.map((at) => clock.localDay(new Date(at)).key).filter((key) => key >= firstDay && key <= today),
  );
  const due = days.has(today) || days.size < CONVERSATION_DAYS_A_WEEK;
  return { shadowing: true, retell: hasText, conversation: due && !offline };
}

// The weekly conversation with a person, from A2.1 on (north star section 6, module 7). The app
// cannot provide the person, so a week without one has no consequence: nothing here counts, warns
// about or catches up on missed weeks.
import type { Sublevel, TalkScenario } from "../content/types";
import type { Clock } from "../ports/clock";
import type { LedgerEntry, NewLedgerEntry } from "../ports/ledger-store";

export const CONVERSATION_SECONDS = 30 * 60;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface WeeklySlot {
  /** This week's task card. It stays the same until a conversation has been marked done. */
  scenario: TalkScenario;
  done: boolean;
}

/** Monday of the local week and Monday of the next, as day keys. Keys are dates, so UTC is exact. */
function thisWeek(clock: Clock): [from: string, before: string] {
  const today = Date.parse(clock.localDay().key);
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
  const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return [key(monday), key(monday + 7 * DAY_MS)];
}

function doneThisWeek(ledger: readonly LedgerEntry[], clock: Clock): boolean {
  const [from, before] = thisWeek(clock);
  return ledger.some((e) => e.skill === "mensch" && e.day >= from && e.day < before);
}

/** Undefined before A2.1: A1 has no slot. */
export function weeklySlot(
  sublevel: Pick<Sublevel, "id" | "cefrLevel" | "talkScenarios" | "gate">,
  ledger: readonly LedgerEntry[],
  clock: Clock,
): WeeklySlot | undefined {
  if (sublevel.cefrLevel === "A1") return undefined;
  // A scenario the gate tests is not rehearsed with a person beforehand.
  const inGate = new Set(sublevel.gate.tasks.map((task) => ("talkScenario" in task ? task.talkScenario : undefined)));
  const scenarios = sublevel.talkScenarios.filter((s) => !inGate.has(s.id));
  const [monday] = thisWeek(clock);
  const earlier = ledger.filter((e) => e.skill === "mensch" && e.sublevelId === sublevel.id && e.day < monday);
  const scenario = scenarios[earlier.length % scenarios.length];
  return scenario && { scenario, done: doneThisWeek(ledger, clock) };
}

/** What "done" adds to the ledger: nothing if this week already has its conversation. */
export function conversationEntry(
  sublevelId: string,
  ledger: readonly LedgerEntry[],
  clock: Clock,
): NewLedgerEntry | undefined {
  if (doneThisWeek(ledger, clock)) return undefined;
  return { startedAt: clock.now().toISOString(), seconds: CONVERSATION_SECONDS, sublevelId, skill: "mensch" };
}

// What closing the window cut off: no code ran then, so it is put right on the next start.
import { blockEntry } from "@/engine/ledger";
import type { Services } from "./types";

/** A text that was typed and never stored becomes an attempt, like one saved on leaving. */
async function keepDraft({ settings, attempts }: Services, key: "writing" | "practiceWriting") {
  const writing = await settings.get(key);
  if (!writing?.draft.trim()) return;
  const { sublevelId, taskId, draft, at } = writing;
  const stored = await attempts.list({ sublevelId, kind: "writing" });
  if (stored.some((a) => a.taskId === taskId && a.response === draft)) return;
  await attempts.save({ at, sublevelId, kind: "writing", taskId, response: draft, feedback: null });
}

/** The time of a visit that was never booked. */
async function bookVisit({ settings, attempts, ledger, clock }: Services) {
  const open = await settings.get("openVisit");
  if (!open) return;
  const { sublevelId } = open;
  const entries = await ledger.list({ sublevelId });
  const entry = blockEntry(
    {
      ...open,
      attempts: open.kind === "write" ? await attempts.list({ sublevelId, kind: "writing" }) : [],
      ledger: entries,
    },
    clock,
  );
  // It may have been booked just before the window closed.
  if (entry && !entries.some((e) => e.skill === entry.skill && e.startedAt === entry.startedAt)) {
    await ledger.append(entry);
  }
  await settings.set("openVisit", null);
}

/** Never rejects: what cannot be put right now is tried again on the next start. */
export async function recover(services: Services): Promise<void> {
  // The text first: the writing time counts only when something was stored.
  await keepDraft(services, "writing").catch(() => {});
  await keepDraft(services, "practiceWriting").catch(() => {});
  await bookVisit(services).catch(() => {});
}

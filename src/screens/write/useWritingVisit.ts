// The time of one practice task, booked under `writing`. Not the session's useBlockVisit: that one
// also moves the daily session on, which extra practice must not do.
import { useEffect, useState } from "react";
import type { LedgerEntry } from "@/ports/ledger-store";
import { blockEntry } from "@/engine/ledger";
import { createStopwatch, HEARTBEAT_MS } from "@/engine/stopwatch";
import { record } from "../session/record";
import type { Services } from "../session/types";

export function useWritingVisit(services: Services, sublevelId: string, plannedMinutes: number) {
  const [failed, setFailed] = useState(false);
  /** The ledger's limit is reached: more time here adds nothing. */
  const [full, setFull] = useState(false);

  useEffect(() => {
    const watch = createStopwatch(services.clock);
    const visit = () => ({
      kind: "write" as const,
      sublevelId,
      stretches: watch.stretches(),
      plannedMinutes,
      needsConnection: false,
    });
    let ledger: LedgerEntry[] | undefined;
    // Asked of the engine's own rule: would one more second of writing still be booked?
    const look = () => {
      if (!ledger) return;
      const now = services.clock.now();
      const stretches = [...watch.stretches(), { from: now.toISOString(), to: new Date(now.getTime() + 1000).toISOString() }];
      const attempts = [{ at: stretches.at(-1)!.to, kind: "writing" as const, sublevelId }];
      const entry = blockEntry({ ...visit(), stretches, attempts, ledger }, services.clock);
      setFull((entry?.seconds ?? 0) <= watch.seconds());
    };
    services.ledger.list({ sublevelId }).then(
      (entries) => {
        ledger = entries;
        look();
      },
      // Not knowing is no reason to say that nothing counts.
      () => {},
    );
    // Saved as it goes: closing the window runs no code, and the next start books it from this.
    const keep = () => {
      look();
      const now = visit();
      record(services, () => services.settings.set("openVisit", now), "openVisit").then(
        () => setFailed(false),
        () => setFailed(true),
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") watch.stop();
      else watch.start();
      keep();
    };
    if (document.visibilityState !== "hidden") watch.start();
    keep();
    const beat = setInterval(() => {
      watch.beat();
      keep();
    }, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(beat);
      document.removeEventListener("visibilitychange", onVisibility);
      watch.stop();
      keep();
      const done = visit();
      record(services, async () => {
        const entry = blockEntry(
          {
            ...done,
            // Listed only now, after the form has saved what it held when it was closed.
            attempts: await services.attempts.list({ sublevelId, kind: "writing" }),
            ledger: await services.ledger.list({ sublevelId }),
          },
          services.clock,
        );
        if (entry) await services.ledger.append(entry);
        await services.settings.set("openVisit", null);
        // What fails here stays in `openVisit`, and is booked when the list is next loaded.
      }).catch(() => {});
    };
  }, [services, sublevelId, plannedMinutes]);

  return { failed, full };
}

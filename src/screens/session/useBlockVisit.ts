// What a visit to a block leaves behind: where the session stands, so that it can be resumed, and
// one ledger entry for the time really spent. Both are saved as the visit goes, because closing
// the window runs no code (./recover books what was left open).
import { useEffect, useRef, useState } from "react";
import { updateKnownWords } from "@/engine/known";
import { blockEntry } from "@/engine/ledger";
import { createStopwatch, HEARTBEAT_MS, type Stopwatch } from "@/engine/stopwatch";
import { listSublevels } from "@/content/curriculum";
import { record } from "./record";
import type { Block } from "@/ports/session";
import type { Lesson, Services } from "./types";

interface Visit {
  watch: Stopwatch;
  /** Time spent in this block by earlier visits. */
  before: number;
  done: boolean;
}

export function useBlockVisit(
  lesson: Lesson,
  services: Services,
  /**
   * `shadowLines` are those of today's text, which are saved; `canSpeak` says whether there is any
   * line; `summaries` are the closing lines of the finished blocks.
   */
  state: {
    index: number;
    running: boolean;
    paused: boolean;
    shadowLines: string[];
    canSpeak: boolean;
    summaries: Record<string, string>;
  },
) {
  const { plan } = lesson;
  const { index, running, paused, shadowLines, canSpeak, summaries } = state;
  const [saveError, setSaveError] = useState<string>();
  const visit = useRef<Visit>(undefined);
  /** Whether the reading block of this visit got its text, or the learner spoke in the speaking block. */
  const handed = useRef(false);
  const latest = useRef({ paused, shadowLines, canSpeak, summaries });
  latest.current = { paused, shadowLines, canSpeak, summaries };

  const report = (e: unknown) => setSaveError(String(e));

  function save(blockIndex: number, secondsDone: number, finished = latest.current.summaries) {
    const lines = latest.current.shadowLines;
    const progress = {
      day: plan.day,
      sublevelId: plan.sublevelId,
      blockIndex,
      secondsDone,
      ...(lines.length && { shadowLines: lines }),
      ...(Object.keys(finished).length && { summaries: finished }),
    };
    record(services, () => services.settings.set("sessionProgress", progress), "sessionProgress").catch(report);
  }

  /** The block did nothing but say that it could not. */
  const idle = (block: Block) =>
    (block.kind === "input" && !handed.current) ||
    (block.kind === "speak" && !latest.current.canSpeak && !handed.current) ||
    (block.kind === "grammar" && !lesson.grammar);

  /** Where the visit stands now. */
  function saveHere() {
    const now = visit.current;
    if (!now || now.done) return;
    save(index, now.before + now.watch.seconds());
    const block = plan.blocks[index]!;
    const visitSoFar = {
      kind: block.kind,
      sublevelId: plan.sublevelId,
      stretches: now.watch.stretches(),
      plannedMinutes: block.minutes,
      needsConnection: idle(block),
    };
    record(services, () => services.settings.set("openVisit", visitSoFar), "openVisit").catch(report);
  }

  useEffect(() => {
    const block = plan.blocks[index];
    if (!running || !block) return;
    const { clock } = services;
    const resumed = lesson.progress?.day === plan.day && lesson.progress.blockIndex === index;
    const now: Visit = {
      watch: createStopwatch(clock),
      before: resumed ? lesson.progress!.secondsDone : 0,
      done: false,
    };
    visit.current = now;
    handed.current = false;
    const onScreen = () => !latest.current.paused && document.visibilityState !== "hidden";
    if (onScreen()) now.watch.start();
    saveHere();
    const beat = setInterval(() => {
      now.watch.beat();
      saveHere();
    }, HEARTBEAT_MS);
    const onVisibility = () => {
      if (onScreen()) now.watch.start();
      else now.watch.stop();
      saveHere();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(beat);
      document.removeEventListener("visibilitychange", onVisibility);
      saveHere();
      now.watch.stop();
      const stretches = now.watch.stretches();
      const needsConnection = idle(block);
      record(services, async () => {
        const sublevelId = plan.sublevelId;
        const entry = blockEntry(
          {
            kind: block.kind,
            sublevelId,
            stretches,
            needsConnection,
            // Listed only now, after the write block has saved what it held when it was closed.
            attempts: block.kind === "write" ? await services.attempts.list({ sublevelId, kind: "writing" }) : [],
            plannedMinutes: block.minutes,
            ledger: await services.ledger.list({ sublevelId }),
          },
          clock,
        );
        if (entry) await services.ledger.append(entry);
        await services.settings.set("openVisit", null);
      }).catch(report);
    };
    // A visit is one block on screen; the rest is read when it is needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, running]);

  useEffect(() => {
    const now = visit.current;
    if (!now || now.done) return;
    if (paused) now.watch.stop();
    else if (document.visibilityState !== "hidden") now.watch.start();
    saveHere();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, shadowLines]);

  return {
    saveError,
    /** The reading block got today's text. */
    textArrived() {
      handed.current = true;
    },
    /** The learner spoke, so a speaking block without lines was not idle. */
    spoke() {
      handed.current = true;
      saveHere();
    },
    /** The block is finished: a session reopened now starts at the next one. */
    done(summary: string) {
      if (visit.current) visit.current.done = true;
      save(index + 1, 0, { ...latest.current.summaries, [index]: summary });
      // The words just learned count for today's text.
      if (plan.blocks[index]?.kind === "srs") {
        record(services, () =>
          updateKnownWords(lesson.sublevel, listSublevels(), { known: services.known, cards: services.cards }),
        ).catch(report);
      }
    },
  };
}

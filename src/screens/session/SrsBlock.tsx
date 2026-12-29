import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { germanForm, review } from "@/engine/scheduler";
import type { Clock } from "@/ports/clock";
import type { Rating } from "@/ports/review-log";
import { ignoreRepeat } from "./srs/keys";
import { goOnDespiteClock, isClockSetBack, loadQueue, type Queue } from "./srs/load";
import { TEXT } from "./srs/messages";
import { Production } from "./srs/Production";
import { Recognition } from "./srs/Recognition";
import { notSaved } from "./record";
import { giveUp, saveOf, unsaved, type Save } from "./srs/saving";
import { WordDetails } from "./srs/WordDetails";
import type { BlockProps } from "./types";

/** Seconds spent in the block, without the paused time. */
function useSecondsSpent(clock: Clock, paused: boolean, secondsDone: number) {
  const before = useRef(secondsDone * 1000);
  const since = useRef<number>(undefined);
  useEffect(() => {
    if (paused) return;
    since.current = clock.now().getTime();
    return () => {
      before.current += clock.now().getTime() - since.current!;
      since.current = undefined;
    };
  }, [clock, paused]);
  return () => (before.current + (since.current === undefined ? 0 : clock.now().getTime() - since.current)) / 1000;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * North star §6, module 1: the due reviews, then today's new words, for the minutes of the block.
 * Needs `services` clock, cards, reviews, known, errors and speech. It writes no ledger time.
 */
export function SrsBlock({ block, sublevel, l1, services, paused, secondsDone, onDone, onHold }: BlockProps) {
  const [queue, setQueue] = useState<Queue>();
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [askClock, setAskClock] = useState(false);
  const [index, setIndex] = useState(0);
  const [timeUp, setTimeUp] = useState(false);
  /** Where the answer to the card on screen stands; undefined while there is none. */
  const [answer, setAnswer] = useState<"saving" | "saved" | "failed" | "partly">();
  const [saveError, setSaveError] = useState<string>();
  /** The save that failed last was only given up on: it may still arrive. */
  const [unsure, setUnsure] = useState(false);
  const [voice, setVoice] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);

  /** What the summary counts: only answers that were stored. */
  const tally = useRef({ reviews: 0, lapses: 0, fresh: new Set<string>() });
  const pending = useRef<{ save: Save; counted(): void }>(undefined);
  const sound = useRef<AbortController>(undefined);
  const root = useRef<HTMLDivElement>(null);
  // Counts only once there are words: correcting the date while asked about it moves the clock by days.
  const spent = useSecondsSpent(services.clock, paused || !queue, secondsDone);
  const outOfTime = () => spent() >= block.minutes * 60;

  useEffect(() => {
    let left = false;
    const load = async () =>
      // A check that fails must not keep the block shut; a lasting fault shows when the words are read.
      (await isClockSetBack(sublevel, services).catch(() => false)) ? undefined : loadQueue(sublevel, services);
    load().then(
      (loaded) => {
        if (left) return;
        if (!loaded) {
          onHold?.(true);
          return setAskClock(true);
        }
        setQueue(loaded);
        if (loaded.entries.length && outOfTime()) setTimeUp(true);
      },
      (e: unknown) => {
        if (left) return;
        setUnsure(notSaved(e, false, true));
        setLoadError(String(e));
      },
    );
    return () => {
      left = true;
    };
    // Only a retry loads again: a new list in the middle would lose the learner's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    let left = false;
    services.speech.status().then(
      (status) => !left && setVoice(status.state === "ready"),
      () => {},
    );
    return () => {
      left = true;
    };
  }, [services]);

  // Audio ends with a pause, with the card and with the block.
  const stop = () => sound.current?.abort();
  useEffect(() => {
    if (paused) stop();
  }, [paused]);
  useEffect(() => stop, [index]);

  // Each view marks what the keyboard should be on.
  useEffect(() => {
    if (!paused) root.current?.querySelector<HTMLElement>("[data-focus]")?.focus();
  }, [queue, loadError, askClock, index, timeUp, answer, paused]);

  async function play(item: VocabularyItem) {
    stop();
    const { signal } = (sound.current = new AbortController());
    setPlayFailed(false);
    try {
      const clip = await services.speech.synthesize(`${germanForm(item)}. ${item.example.de}`);
      if (!signal.aborted) await services.speech.play(clip, { signal });
    } catch {
      if (!signal.aborted) setPlayFailed(true);
    }
  }

  async function store() {
    const current = pending.current;
    if (!current) return;
    setAnswer("saving");
    setSaveError(undefined);
    try {
      await current.save.run();
    } catch (e) {
      setSaveError(String(e));
      setUnsure(notSaved(e, false, true));
      setAnswer(current.save.started() ? "partly" : "failed");
      return;
    }
    current.counted();
    pending.current = undefined;
    setAnswer("saved");
  }

  const entry = queue?.entries[index];

  function record(rating: Rating, typed?: string, shown?: boolean) {
    const { card, item } = entry!;
    const result = review(card!, rating, services.clock, {
      item,
      answeredBy: typed === undefined ? "self" : "typed",
      typed,
      shown,
    });
    pending.current = {
      save: saveOf(services, result),
      counted: () => {
        if (result.review.previousState !== "new") tally.current.reviews++;
        else if (queue!.fresh.has(item.id)) tally.current.fresh.add(item.id);
        if (result.error) tally.current.lapses++;
      },
    };
    void store();
  }

  function finish() {
    const { reviews, lapses, fresh } = tally.current;
    onDone(`${count(reviews, "review", "reviews")}, ${count(lapses, "lapse", "lapses")}, ${fresh.size} new`);
  }

  function next() {
    stop();
    setPlayFailed(false);
    setSaveError(undefined);
    pending.current = undefined;
    const rest = queue!.entries.slice(index + 1);
    if (!rest.length) return finish();
    // Time is looked at between cards, so an answer is never cut off.
    if (outOfTime()) return setTimeUp(true);
    setAnswer(undefined);
    setIndex(index + 1);
  }

  const button = (label: string, onClick: () => void, focus = false, variant: "default" | "outline" = "default") => (
    <Button
      type="button"
      size="lg"
      variant={variant}
      className="focus-visible:ring-ring"
      data-focus={focus || undefined}
      // The word on screen and its meaning are read out with whichever button gets the focus.
      aria-describedby={focus ? "srs-word srs-meaning" : undefined}
      onKeyDown={ignoreRepeat}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  function view() {
    if (loadError !== undefined) {
      const old = unsaved(services);
      const retry = () => {
        setLoadError(undefined);
        setAttempt((n) => n + 1);
      };
      return (
        <>
          <div role="alert">
            <p lang={l1}>{(!old ? TEXT.loadFailed : !unsure ? TEXT.oldUnsaved : old.started() ? TEXT.oldNoteUnsure : TEXT.oldUnsure)[l1]}</p>
            <p className="text-sm text-muted-foreground">{loadError}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {button("Try again", retry, true)}
            {old &&
              button(
                unsure ? "Go on without waiting" : "Go on without it",
                () => {
                  giveUp(services);
                  retry();
                },
                false,
                "outline",
              )}
            {button("Finish block", () => onDone("Words skipped"), false, "outline")}
          </div>
        </>
      );
    }
    if (askClock) {
      const goOn = () => {
        goOnDespiteClock(services);
        onHold?.(false);
        setAskClock(false);
        setAttempt((n) => n + 1);
      };
      return (
        <>
          <p role="alert" lang={l1} className="text-lg">
            {TEXT.clockSetBack[l1]}
          </p>
          {button("Go on anyway", goOn, true)}
        </>
      );
    }
    if (!queue) {
      return (
        <>
          <p role="status" lang={l1} className="text-lg">
            {TEXT.loading[l1]}
          </p>
          {button("Skip words", () => onDone("Words skipped"), false, "outline")}
        </>
      );
    }
    if (!entry || timeUp) {
      return (
        <>
          <p role="status" lang={l1} className="text-xl">
            {(timeUp ? TEXT.timeUp : TEXT.none)[l1]}
          </p>
          {button("Finish block", timeUp ? finish : () => onDone("No words today"), true)}
        </>
      );
    }

    const { item, card } = entry;
    const onPlay = voice ? (word: VocabularyItem) => void play(word) : undefined;
    const last = index === queue.entries.length - 1;
    const onward = last ? "Finish block" : "Next";
    return (
      <>
        <p className="text-muted-foreground">
          {index + 1} of {queue.entries.length}
          {!card && ": new word"}
        </p>
        {/* A new one for each entry, so that nothing typed or revealed is carried over. */}
        <div key={index} className="w-full">
          {!card ? (
            <WordDetails item={item} l1={l1} pronunciations={services.pronunciations} onPlay={onPlay} />
          ) : card.direction === "production" ? (
            <Production item={item} queue={queue} l1={l1} pronunciations={services.pronunciations} onPlay={onPlay} onAnswer={record} />
          ) : (
            <Recognition
              item={item}
              l1={l1}
              paused={paused}
              pronunciations={services.pronunciations}
              onPlay={onPlay}
              onAnswer={record}
            />
          )}
        </div>
        {playFailed && (
          <p role="alert" lang={l1}>
            {TEXT.playFailed[l1]}
          </p>
        )}
        {answer === "failed" || answer === "partly" ? (
          <>
            <div role="alert">
              <p lang={l1}>{(answer === "partly"
                  ? unsure
                    ? TEXT.noteUnsure
                    : TEXT.partlySaved
                  : unsure
                    ? TEXT.saveUnsure
                    : TEXT.saveFailed)[l1]}</p>
              <p className="text-sm text-muted-foreground">{saveError}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              {button("Try again", () => void store(), true)}
              {button(
                unsure ? "Go on without waiting" : answer === "partly" ? "Go on without the rest" : "Go on without saving",
                () => {
                  // What is stored happened, so the summary counts it.
                  if (answer === "partly") pending.current!.counted();
                  giveUp(services);
                  next();
                },
                false,
                "outline",
              )}
            </div>
          </>
        ) : (
          (!card || answer === "saved") && button(onward, next, true)
        )}
      </>
    );
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-6">
      {view()}
    </div>
  );
}

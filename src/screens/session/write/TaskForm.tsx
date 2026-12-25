import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import type { WriteTask } from "@/content/types";
import type { CorrectionResult } from "@/engine/correction";
import { countWords, isWritten, MIN_WRITTEN_WORDS } from "@/engine/lesson";
import type { Attempt } from "@/ports/attempt-store";
import type { ErrorEntry } from "@/ports/error-log";
import type { WritingState } from "@/ports/session";
import { record } from "../record";
import type { BlockProps } from "../types";
import { checkText, storedFeedback, type Check } from "./check";
import { Corrections } from "./Corrections";
import { Editor } from "./Editor";
import { COACH_FAILURES, TEXT, unplacedRemarks } from "./messages";

/** A save that takes longer than this is reported, so that the block can still be finished. */
const SAVE_WAIT_MS = 5000;

type Feedback = Check & { text: string; result: Extract<CorrectionResult, { kind: "feedback" }> };

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const clockFace = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

interface TaskFormProps extends BlockProps {
  task: WriteTask;
  /** Where the state of this visit is kept. */
  stateKey?: "writing" | "practiceWriting";
  /** Outside the session: no block to finish, and nothing about another day. */
  practice?: boolean;
}

/** What makes two log entries the same mistake: the kind and the words, however they are spaced. */
const mistakeOf = ({ tags, wrong }: ErrorEntry) => `${tags.join()} ${wrong.trim().split(/\s+/).join(" ")}`;

export function TaskForm(props: TaskFormProps) {
  const { stateKey = "writing", practice = false } = props;
  const { task, plan, block, sublevel, l1, services, paused, secondsDone, onDone } = props;
  const [draft, setDraft] = useState("");
  const [gloss, setGloss] = useState(false);
  const [offline, setOffline] = useState(false);
  const [elapsed, setElapsed] = useState(secondsDone);
  const [checking, setChecking] = useState(false);
  /** "Finish block" ended a running check, and the block stayed. */
  const [stopped, setStopped] = useState(false);
  /** The last check that gave feedback. */
  const [feedback, setFeedback] = useState<Feedback>();
  /** The last submit, when neither checker answered it. */
  const [unchecked, setUnchecked] = useState<Check | "broken">();
  /** A text can be checked, edited and checked once more. */
  const [checks, setChecks] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [empty, setEmpty] = useState(false);
  /** The last text the learner submitted: the summary line is about this one. */
  const [submitted, setSubmitted] = useState<string>();
  const [unchanged, setUnchanged] = useState(false);
  const [savedText, setSavedText] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const [finishing, setFinishing] = useState(false);
  /** "Finish block" found the text unsaved and said so; a second press leaves it. */
  const [refused, setRefused] = useState(false);
  const [logFailed, setLogFailed] = useState(false);
  const [draftUnread, setDraftUnread] = useState(false);
  const [draftNotKept, setDraftNotKept] = useState(false);
  /** The learner has done something here that is worth keeping. */
  const changed = useRef(false);
  /** Set once the earlier visit has been read; until then nothing is saved over it. */
  const [ready, setReady] = useState(false);
  const restoring = useRef<Promise<void>>(undefined);
  /** The block is gone from the screen, so nothing more is sent. */
  const left = useRef(false);
  /** The earlier visit used up the resubmit or showed the fixes. */
  const closed = useRef(false);
  /** The learner has typed here, so an earlier text must not replace what is in the box. */
  const typed = useRef(false);

  const running = useRef<AbortController>(undefined);
  const stored = useRef("");
  /** Something stored for this task uses it up, so it is not offered again for being short. */
  const written = useRef(false);
  const pending = useRef<{ text: string; done: Promise<boolean> }>(undefined);
  const warned = useRef<string>(undefined);
  const busy = useRef(false);
  const pauses = useRef(0);
  /** Numbers the saves: a slow old one must not speak for a newer text. */
  const newest = useRef(0);
  /** The text of the newest save, and the number of the one `stored` came from. */
  const latest = useRef("");
  const storedNumber = useRef(0);
  const logged = useRef(false);
  const loggedMistakes = useRef(new Set<string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const toFocus = useRef<"heading" | "status">(undefined);

  const started = feedback !== undefined;
  const done = revealed || checks === 2;
  const timeLeft = Math.max(0, block.minutes * 60 - elapsed);

  async function save(text: string, checked: Attempt["feedback"]): Promise<boolean> {
    const number = ++newest.current;
    latest.current = text;
    try {
      await services.attempts.save({
        at: services.clock.now().toISOString(),
        sublevelId: sublevel.id,
        kind: "writing",
        taskId: task.id,
        response: text,
        feedback: checked,
      });
    } catch {
      // Feedback that cannot be saved does not matter here if the text itself already is.
      if (number === newest.current) setSaveFailed(stored.current !== text);
      return false;
    }
    written.current ||= isWritten({ response: text, feedback: checked } as Attempt);
    // An older save that answers late does not replace what a newer one stored.
    if (number > storedNumber.current) {
      storedNumber.current = number;
      stored.current = text;
      setSavedText(text);
    }
    // Also an older save of the newest text: that text is stored now.
    if (text === latest.current) setSaveFailed(false);
    return true;
  }

  /** Saves what has been typed, unless that very text is saved or being saved. */
  function keep(text: string): Promise<boolean> {
    if (text === stored.current) setSaveFailed(false);
    if (!text.trim() || text === stored.current) return Promise.resolve(true);
    if (pending.current?.text === text) return pending.current.done;
    const done = save(text, null).finally(() => {
      if (pending.current?.done === done) pending.current = undefined;
    });
    pending.current = { text, done };
    return done;
  }

  function inTime(saving: Promise<boolean>): Promise<boolean> {
    return new Promise((resolve) => {
      const late = setTimeout(() => {
        setSaveFailed(true);
        resolve(false);
      }, SAVE_WAIT_MS);
      void saving.then((ok) => {
        clearTimeout(late);
        resolve(ok);
      });
    });
  }

  // However the block goes away, the text is saved and nothing is waited for any more.
  const pausing = useRef(() => {});
  const leave = useRef(() => {});
  useEffect(() => {
    pausing.current = () => void keep(draft.normalize("NFC"));
    leave.current = () => {
      running.current?.abort();
      const text = draft.normalize("NFC");
      // Nobody is left to press anything, so a save that fails is tried once more here.
      void keep(text).then((ok) => ok || keep(text));
    };
  });
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      leave.current();
    };
  }, []);

  useEffect(() => {
    let gone = false;
    // A setting that cannot be read is reported when the text is submitted.
    services.settings.get("offlineMode").then(
      (on) => !gone && setOffline(on === true),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [services]);

  // A session left or closed in this block comes back as it was. Stored texts are not saved again,
  // and feedback that is shown again is not logged again. What was typed while this was read stays
  // in the box; the count of resubmits, the log flag and the feedback come back all the same.
  useEffect(() => {
    let gone = false;
    const otherKey = stateKey === "writing" ? "practiceWriting" : "writing";
    restoring.current = Promise.allSettled([
      services.settings.get(stateKey),
      services.attempts.list({ sublevelId: sublevel.id, kind: "writing" }),
      services.settings.get(otherKey),
    ]).then(([kept, listed, other]) => {
      if (gone) return;
      // A state that cannot be read leaves the stored texts to go by, and the other way round.
      const ofToday = (read: PromiseSettledResult<WritingState | undefined>) => {
        const value = read.status === "fulfilled" ? read.value : undefined;
        return value?.day === plan.day && value.sublevelId === sublevel.id && value.taskId === task.id ? value : undefined;
      };
      const state = ofToday(kept);
      // Session and practice can check the very same text, so each also knows what the other logged.
      for (const mistake of [state, ofToday(other)].flatMap((s) => s?.loggedMistakes ?? [])) {
        loggedMistakes.current.add(mistake);
      }
      const ofTask = listed.status === "fulfilled" ? listed.value.filter((a) => a.taskId === task.id) : [];
      written.current ||= ofTask.some(isWritten);
      const last = ofTask.filter((a) => services.clock.localDay(new Date(a.at)).key === plan.day).at(-1);
      if (listed.status === "rejected" && !state) setDraftUnread(true);
      if (last) {
        stored.current = last.response;
        setSavedText(last.response);
      }
      const text = state?.draft ?? last?.response;
      if (text !== undefined && !typed.current) setDraft(text);
      if (state) {
        setSubmitted((now) => now ?? state.submitted);
        setChecks(state.checks);
        setRevealed(state.revealed);
        logged.current = state.logged;
        closed.current = state.revealed || state.checks >= 2;
        if (state.feedback) {
          const { text: about, shown, more, unplaced, coachFailure, toolFailed } = state.feedback;
          // The log was made when the feedback first came.
          const result = { kind: "feedback" as const, shown, more, unplaced, log: [] };
          setFeedback({ text: about, result, coachFailure, toolFailed });
        }
      }
      setReady(true);
    });
    return () => {
      gone = true;
    };
  }, [services, sublevel.id, task.id, plan.day, stateKey]);

  // Kept as it changes, because closing the window runs no code.
  useEffect(() => {
    if (!ready || !changed.current) return;
    const state: WritingState = {
      day: plan.day,
      sublevelId: sublevel.id,
      taskId: task.id,
      at: services.clock.now().toISOString(),
      draft: draft.normalize("NFC"),
      ...(submitted !== undefined && { submitted }),
      checks,
      revealed,
      logged: logged.current,
      loggedMistakes: [...loggedMistakes.current],
      ...(feedback && {
        feedback: {
          text: feedback.text,
          shown: feedback.result.shown,
          more: feedback.result.more,
          unplaced: feedback.result.unplaced,
          ...(feedback.coachFailure && { coachFailure: feedback.coachFailure }),
          toolFailed: feedback.toolFailed,
        },
      }),
    };
    record(services, () => services.settings.set(stateKey, state), stateKey).then(
      () => setDraftNotKept(false),
      () => setDraftNotKept(true),
    );
    // Only a change of what the learner sees is worth writing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, draft, submitted, checks, revealed, feedback]);

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [paused]);

  // Saved at a pause, because the window can be closed or the session left from there.
  useEffect(() => {
    if (!paused) return;
    pauses.current++;
    pausing.current();
  }, [paused]);

  // After a check and after "Show fixes", go to what has appeared.
  useEffect(() => {
    const target = toFocus.current;
    if (paused || !target) return;
    // A moment later: on Resume the session puts the focus back where it was, after this effect.
    const later = setTimeout(() => {
      // Something newer may be waiting to appear; its own turn comes with the next render.
      if (toFocus.current !== target) return;
      toFocus.current = undefined;
      (target === "status" ? status : heading).current?.focus();
    });
    return () => clearTimeout(later);
  }, [paused, feedback, unchecked, revealed]);

  async function submit() {
    if (running.current || busy.current || done) return;
    if (!ready) {
      await restoring.current;
      if (left.current || closed.current || running.current) return;
    }
    // Once, before anything else: the checkers count positions in this very text.
    const text = draft.normalize("NFC");
    setEmpty(!text.trim());
    if (!text.trim()) return;
    changed.current = true;
    setDraft(text);
    setSubmitted(text);
    setRefused(false);
    setUnchecked(undefined);
    setStopped(false);
    // Checking the same text again is only worth it when a checker was missing.
    const same = feedback?.text === text;
    const nothingNew = same && !feedback.coachFailure && !feedback.toolFailed;
    setUnchanged(nothingNew);
    if (nothingNew) return;
    const abort = new AbortController();
    running.current = abort;
    setChecking(true);
    // Saved first, so that no failure or slow answer after this can lose the text.
    await inTime(keep(text));
    let check: Check | "broken";
    try {
      check = await checkText(text, { services, sublevel, l1 }, abort.signal);
    } catch {
      check = "broken";
    }
    if (abort.signal.aborted) return;
    running.current = undefined;
    setChecking(false);
    // With no feedback there is no heading to go to, so the focus goes to the message.
    if (check === "broken" || check.result.kind === "no-feedback") {
      toFocus.current = "status";
      return setUnchecked(check);
    }
    toFocus.current = "heading";
    const { result } = check;
    setFeedback({ ...check, result, text });
    // Only a changed text uses up the resubmit.
    if (!same) setChecks((n) => n + 1);
    // One of the two checks goes into the log: the first with a sure correction. Unconfirmed entries
    // do not use up that turn, and what is in the log already is not added again.
    const fresh = logged.current ? [] : result.log.filter((entry) => !loggedMistakes.current.has(mistakeOf(entry)));
    if (fresh.length > 0) {
      for (const entry of fresh) loggedMistakes.current.add(mistakeOf(entry));
      logged.current = fresh.some((entry) => !entry.unconfirmed);
      record(services, () => services.errors.add(fresh)).catch(() => setLogFailed(true));
    }
    await save(text, storedFeedback(result));
  }

  /** The line is about the text submitted last, or what is typed if nothing was. */
  function summary(): string {
    const text = submitted ?? draft;
    const words = countWords(text);
    if (!words) return "No text written";
    if (feedback?.text !== text) {
      const line = `${counted(words, "word")}, not checked`;
      // A short text that was never checked does not use up its task, and the learner is told.
      const comesBack = !practice && !feedback && !written.current && countWords(draft) < MIN_WRITTEN_WORDS;
      return comesBack ? `${line}. ${TEXT.comesBack[l1]}` : line;
    }
    const { result, coachFailure, toolFailed } = feedback;
    const part = coachFailure || toolFailed ? ", checked in part" : "";
    const corrections = counted(result.shown.length + result.more, "correction");
    const hidden = result.unplaced ? `, ${counted(result.unplaced, "remark")} not shown` : "";
    return `${counted(words, "word")}, ${corrections}${hidden}${part}`;
  }

  async function finish() {
    if (busy.current) return;
    busy.current = true;
    if (running.current) setStopped(true);
    running.current?.abort();
    running.current = undefined;
    setChecking(false);
    setFinishing(true);
    const text = draft.normalize("NFC");
    const before = pauses.current;
    const ok = await inTime(keep(text));
    busy.current = false;
    setFinishing(false);
    // The learner paused while it saved: they are not finishing any more.
    if (pauses.current !== before) return;
    if (!ok && warned.current !== text) {
      warned.current = text;
      return setRefused(true);
    }
    onDone(summary());
  }

  function reveal() {
    changed.current = true;
    toFocus.current = "heading";
    setRevealed(true);
  }

  const found = feedback?.result.shown.length ?? 0;
  const unplaced = feedback?.result.unplaced ?? 0;
  const noneFound = feedback?.coachFailure
    ? TEXT.toolFoundNone
    : feedback?.toolFailed
      ? TEXT.coachFoundNone
      : TEXT.noneFound;

  return (
    <div className="flex flex-col items-start gap-4">
      <p lang="de" className="text-muted-foreground">
        {task.format}
      </p>
      <p id="write-instructions" lang="de" className="text-2xl">
        {task.instructions}
      </p>
      <Button variant="outline" className="focus-visible:ring-ring" aria-expanded={gloss} onClick={() => setGloss(!gloss)}>
        {gloss ? "Hide translation" : "Show translation"}
      </Button>
      {gloss && (
        <p lang={l1} className="text-lg">
          {task.instructionsGloss[l1]}
        </p>
      )}
      {offline && !started && !unchecked && (
        <p role="status" lang={l1}>
          {TEXT.offlineNotice[l1]}
        </p>
      )}

      {!started && (
        <p role="timer" className="text-muted-foreground">
          {timeLeft ? `Time left: ${clockFace(timeLeft)}` : "Time is up"}
        </p>
      )}
      <p role="status" lang={l1}>
        {!started && !timeLeft && TEXT.timeUp[l1]}
      </p>

      <Editor
        value={draft}
        l1={l1}
        readOnly={checking || finishing || done}
        describedBy="write-instructions"
        onChange={(value) => {
          typed.current = true;
          changed.current = true;
          setDraft(value);
          setUnchanged(false);
        }}
        onSubmit={submit}
      />
      <p className="text-muted-foreground">
        {counted(countWords(draft), "word")} (aim: {task.minWords} to {task.maxWords})
      </p>

      {/* Always there, so that a screen reader announces what appears in it. */}
      <div
        ref={status}
        tabIndex={-1}
        role="status"
        lang={l1}
        className="rounded-sm text-lg focus-visible:outline-2 focus-visible:outline-ring"
      >
        {draftUnread && <p>{TEXT.draftUnread[l1]}</p>}
        {empty && !draft.trim() && <p>{TEXT.empty[l1]}</p>}
        {checking && <p>{TEXT.checking[l1]}</p>}
        {stopped && !finishing && !done && <p>{TEXT.checkStopped[l1]}</p>}
        {finishing && <p>{TEXT.saving[l1]}</p>}
        {unchanged && <p>{TEXT.unchanged[l1]}</p>}
        {unchecked && (
          <>
            {unchecked !== "broken" && unchecked.coachFailure && <p>{COACH_FAILURES[unchecked.coachFailure][l1]}</p>}
            <p>{TEXT.nothingChecked[l1]}</p>
            {feedback && <p>{TEXT.earlierHints[l1]}</p>}
          </>
        )}
      </div>

      {feedback && (
        <section aria-labelledby="write-feedback" className="flex w-full flex-col items-start gap-4">
          <h2
            id="write-feedback"
            ref={heading}
            tabIndex={-1}
            className="rounded-sm text-2xl font-semibold focus-visible:outline-2 focus-visible:outline-ring"
          >
            {revealed ? "Fixes" : "Feedback"}
          </h2>
          {feedback.coachFailure && (
            <div lang={l1}>
              <p>{COACH_FAILURES[feedback.coachFailure][l1]}</p>
              <p>{TEXT.coachMissing[l1]}</p>
            </div>
          )}
          {feedback.toolFailed && <p lang={l1}>{TEXT.toolMissing[l1]}</p>}
          {(found > 0 || unplaced === 0) && (
            <p lang={l1} className="text-lg">
              {found === 0 ? noneFound[l1] : revealed ? TEXT.fixesShown[l1] : TEXT.hintsFirst[l1]}
            </p>
          )}
          {unplaced > 0 && (
            <p lang={l1} className="text-lg">
              {unplacedRemarks(unplaced)[l1]}
            </p>
          )}
          <Corrections text={feedback.text} shown={feedback.result.shown} more={feedback.result.more} l1={l1} revealed={revealed} />
        </section>
      )}

      {saveFailed && (
        <p role="alert" lang={l1}>
          {TEXT.textNotSaved[l1]}
        </p>
      )}
      {refused && saveFailed && (
        <p role="alert" lang={l1}>
          {(practice ? TEXT.finishPracticeAnyway : TEXT.finishAnyway)[l1]}
        </p>
      )}
      {/* The session hides the block while paused, so this is shown outside it. */}
      {paused &&
        draft.trim() &&
        draft.normalize("NFC") !== savedText &&
        createPortal(
          <p role="alert" lang={l1} className="fixed inset-x-0 bottom-0 border-t-2 border-destructive bg-background p-4">
            {(saveFailed ? TEXT.pausedNotSaved : TEXT.pausedSaving)[l1]}
          </p>,
          document.body,
        )}
      {draftNotKept && (
        <p role="alert" lang={l1}>
          {TEXT.draftNotKept[l1]}
        </p>
      )}
      {logFailed && (
        <p role="alert" lang={l1}>
          {TEXT.errorsNotSaved[l1]}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        {!done && (
          // Not `disabled`, which would drop the focus while the check runs.
          <Button
            size="lg"
            className="focus-visible:ring-ring"
            aria-disabled={checking}
            onKeyDown={ignoreRepeat}
            onClick={submit}
          >
            {unchecked ? "Try again" : started ? "Submit again" : "Submit"} (Ctrl+Enter)
          </Button>
        )}
        {found > 0 && !revealed && !checking && (
          <Button size="lg" variant="outline" className="focus-visible:ring-ring" onKeyDown={ignoreRepeat} onClick={reveal}>
            Show fixes
          </Button>
        )}
        <Button
          size="lg"
          variant="outline"
          className="focus-visible:ring-ring"
          aria-disabled={finishing}
          onKeyDown={ignoreRepeat}
          onClick={finish}
        >
          {practice ? "Finish practice" : "Finish block"}
        </Button>
      </div>
    </div>
  );
}

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { WriteTask } from "@/content/types";
import type { CorrectionResult } from "@/engine/correction";
import type { Attempt } from "@/ports/attempt-store";
import type { BlockProps } from "../types";
import { checkText, storedFeedback, type Check } from "./check";
import { Corrections } from "./Corrections";
import { Editor } from "./Editor";
import { COACH_FAILURES, TEXT } from "./messages";

type Feedback = Check & { text: string; result: Extract<CorrectionResult, { kind: "feedback" }> };

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

const countWords = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const clockFace = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export function TaskForm(props: BlockProps & { task: WriteTask }) {
  const { task, sublevel, l1, services, paused, secondsDone, onDone } = props;
  const [draft, setDraft] = useState("");
  const [gloss, setGloss] = useState(false);
  const [offline, setOffline] = useState(false);
  const [elapsed, setElapsed] = useState(secondsDone);
  const [checking, setChecking] = useState(false);
  /** The last check that gave feedback. */
  const [feedback, setFeedback] = useState<Feedback>();
  /** The last submit, when neither checker answered it. */
  const [unchecked, setUnchecked] = useState<Check | "broken">();
  /** A text can be checked, edited and checked once more. */
  const [checks, setChecks] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [logFailed, setLogFailed] = useState(false);

  const running = useRef<AbortController>(undefined);
  const kept = useRef("");
  const logged = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const toFocus = useRef(false);

  const started = feedback !== undefined;
  const done = revealed || checks === 2;
  const left = Math.max(0, task.minutes * 60 - elapsed);

  async function save(text: string, stored: Attempt["feedback"]) {
    kept.current = text;
    try {
      await services.attempts.save({
        at: services.clock.now().toISOString(),
        sublevelId: sublevel.id,
        kind: "writing",
        taskId: task.id,
        response: text,
        feedback: stored,
      });
      setSaveFailed(false);
    } catch {
      kept.current = "";
      setSaveFailed(true);
    }
  }

  /** Saves what has been typed, unless that very text is saved already. */
  async function keep(text: string) {
    if (text.trim() && text !== kept.current) await save(text, null);
  }

  // However the block goes away, the text is saved and nothing is waited for any more.
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      running.current?.abort();
      void keep(draft.normalize("NFC"));
    };
  });
  useEffect(() => () => leave.current(), []);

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

  useEffect(() => {
    if (paused) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [paused]);

  // After a check and after "Show fixes", go to what has appeared.
  useEffect(() => {
    if (paused || !toFocus.current) return;
    toFocus.current = false;
    heading.current?.focus();
  }, [paused, feedback, unchecked, revealed]);

  async function submit() {
    if (running.current || done) return;
    // Once, before anything else: the checkers count positions in this very text.
    const text = draft.normalize("NFC");
    setEmpty(!text.trim());
    if (!text.trim()) return;
    const abort = new AbortController();
    running.current = abort;
    setDraft(text);
    setChecking(true);
    setUnchecked(undefined);
    // Saved first, so that no failure or slow answer after this can lose the text.
    await keep(text);
    let check: Check | "broken";
    try {
      check = await checkText(text, { services, sublevel, l1 }, abort.signal);
    } catch {
      check = "broken";
    }
    if (abort.signal.aborted) return;
    running.current = undefined;
    setChecking(false);
    toFocus.current = true;
    if (check === "broken" || check.result.kind === "no-feedback") return setUnchecked(check);
    const { result } = check;
    setFeedback({ ...check, result, text });
    setChecks((n) => n + 1);
    // A second check finds the same mistakes again, so only one of the two goes into the log.
    if (result.log.length > 0 && !logged.current) {
      logged.current = true;
      services.errors.add(result.log).catch(() => setLogFailed(true));
    }
    await save(text, storedFeedback(result));
  }

  function finish() {
    leave.current();
    if (!feedback) {
      const words = countWords(draft);
      return onDone(words ? `${counted(words, "word")}, not checked` : "No text written");
    }
    const { text, result, coachFailure, toolFailed } = feedback;
    const part = coachFailure || toolFailed ? ", checked in part" : "";
    const corrections = counted(result.shown.length + result.more, "correction");
    onDone(`${counted(countWords(text), "word")}, ${corrections}${part}`);
  }

  function reveal() {
    toFocus.current = true;
    setRevealed(true);
  }

  const found = feedback?.result.shown.length ?? 0;
  const noneFound = feedback?.coachFailure
    ? TEXT.toolFoundNone
    : feedback?.toolFailed
      ? TEXT.coachFoundNone
      : TEXT.noneFound;

  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground">{task.format}</p>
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
          {left ? `Time left: ${clockFace(left)}` : "Time is up"}
        </p>
      )}
      <p role="status" lang={l1}>
        {!started && !left && TEXT.timeUp[l1]}
      </p>

      <Editor
        value={draft}
        l1={l1}
        readOnly={checking || done}
        describedBy="write-instructions"
        onChange={setDraft}
        onSubmit={submit}
      />
      <p className="text-muted-foreground">
        {counted(countWords(draft), "word")} (aim: {task.minWords} to {task.maxWords})
      </p>

      {/* Always there, so that a screen reader announces what appears in it. */}
      <div role="status" lang={l1} className="text-lg">
        {empty && !draft.trim() && <p>{TEXT.empty[l1]}</p>}
        {checking && <p>{TEXT.checking[l1]}</p>}
        {unchecked && (
          <>
            {unchecked !== "broken" && unchecked.coachFailure && <p>{COACH_FAILURES[unchecked.coachFailure][l1]}</p>}
            <p>{TEXT.nothingChecked[l1]}</p>
            {feedback && <p>{TEXT.earlierHints[l1]}</p>}
          </>
        )}
      </div>

      {(feedback || unchecked) && (
        <section aria-labelledby="write-feedback" className="flex w-full flex-col items-start gap-4">
          <h2
            id="write-feedback"
            ref={heading}
            tabIndex={-1}
            className="rounded-sm text-2xl font-semibold focus-visible:outline-2 focus-visible:outline-ring"
          >
            {revealed ? "Fixes" : "Feedback"}
          </h2>
          {feedback && (
            <>
              {feedback.coachFailure && (
                <div lang={l1}>
                  <p>{COACH_FAILURES[feedback.coachFailure][l1]}</p>
                  <p>{TEXT.coachMissing[l1]}</p>
                </div>
              )}
              {feedback.toolFailed && <p lang={l1}>{TEXT.toolMissing[l1]}</p>}
              <p lang={l1} className="text-lg">
                {found === 0 ? noneFound[l1] : revealed ? TEXT.fixesShown[l1] : TEXT.hintsFirst[l1]}
              </p>
              <Corrections shown={feedback.result.shown} more={feedback.result.more} l1={l1} revealed={revealed} />
            </>
          )}
        </section>
      )}

      {saveFailed && (
        <p role="alert" lang={l1}>
          {TEXT.textNotSaved[l1]}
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
        <Button size="lg" variant="outline" className="focus-visible:ring-ring" onKeyDown={ignoreRepeat} onClick={finish}>
          Finish block
        </Button>
      </div>
    </div>
  );
}

// The hints for one turn, only when the learner asks: hint first, the fix on a second press.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Correction } from "@/engine/correction";
import type { Sublevel } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import type { Recording } from "@/ports/speech";
import type { Check } from "../session/write/check";
import { Corrections } from "../session/write/Corrections";
import { COACH_FAILURES, unplacedRemarks } from "../session/write/messages";
import type { Services } from "../session/types";
import { checkSpoken } from "./check";
import { TEXT } from "./messages";
import { record } from "../session/record";

interface TurnHintsProps {
  text: string;
  recording: Recording;
  sublevel: Sublevel;
  l1: L1;
  services: Services;
  scenarioWords: ReadonlySet<string>;
  /** Nothing is played while the microphone is on. */
  micOn: boolean;
  onPlay(source: Recording | string): void;
  askLabel?: string;
}

/**
 * The turn with the sure fixes put in, last first so that the earlier places stay right. An unsure
 * fix may be wrong German (LanguageTool lists several forms), so it is never said as the answer.
 */
function corrected(text: string, shown: readonly Correction[]): string {
  let out = text;
  let from = text.length;
  for (const { offset, length, right, status } of [...shown].sort((a, b) => b.offset - a.offset)) {
    if (status !== "sure" || right === undefined || offset + length > from) continue;
    out = out.slice(0, offset) + right + out.slice(offset + length);
    from = offset;
  }
  return out === text ? text : out.replace(/ {2,}/g, " ").trim();
}

export function TurnHints(props: TurnHintsProps) {
  const { text, recording, sublevel, l1, services, scenarioWords, micOn, onPlay } = props;
  const { askLabel = "Show hints for this turn" } = props;
  const [check, setCheck] = useState<Check>();
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const abort = useRef(new AbortController());
  useEffect(() => {
    const controller = (abort.current = new AbortController());
    return () => controller.abort();
  }, []);

  async function ask() {
    if (busy) return;
    const { signal } = abort.current;
    setBusy(true);
    try {
      const done = await checkSpoken(text, { services, sublevel, l1 }, signal, scenarioWords);
      if (signal.aborted) return;
      setCheck(done);
      const log = done.result.kind === "feedback" ? done.result.log : [];
      if (log.length) await record(services, () => services.errors.add(log)).catch(() => setNotSaved(true));
    } catch {
      if (signal.aborted) return;
      setCheck({ result: { kind: "no-feedback" }, coachFailure: "failed", toolFailed: true });
    }
    setBusy(false);
  }

  const result = check?.result.kind === "feedback" ? check.result : undefined;
  const fixed = result ? corrected(text, result.shown) : text;
  // A failed Coach can be asked again; anything else is final.
  const again = !check || check.coachFailure !== undefined;
  return (
    <div className="flex flex-col items-start gap-3">
      <div role="status" lang={l1} className="flex flex-col gap-1">
        {busy && <p>{TEXT.checking[l1]}</p>}
        {!busy && check?.coachFailure && <p>{COACH_FAILURES[check.coachFailure][l1]}</p>}
        {result && check?.toolFailed && <p>{TEXT.toolFailed[l1]}</p>}
        {result && result.unplaced > 0 && <p>{unplacedRemarks(result.unplaced)[l1]}</p>}
        {result && !check?.coachFailure && result.shown.length === 0 && result.unplaced === 0 && (
          <p>{TEXT.noErrors[l1]}</p>
        )}
        {notSaved && <p>{TEXT.errorsNotSaved[l1]}</p>}
      </div>
      {result && result.shown.length > 0 && (
        <Corrections text={text} shown={result.shown} more={result.more} l1={l1} revealed={revealed} spoken />
      )}
      <div className="flex flex-wrap gap-2">
        {again && (
          <Button variant="outline" className="focus-visible:ring-ring" aria-disabled={busy} onClick={() => void ask()}>
            {check ? "Check again" : askLabel}
          </Button>
        )}
        {result && result.shown.length > 0 && !revealed && (
          <Button className="focus-visible:ring-ring" onClick={() => setRevealed(true)}>
            Show the fixes
          </Button>
        )}
        {revealed && result && (
          <>
            <Button
              variant="outline"
              className="focus-visible:ring-ring"
              disabled={micOn}
              onClick={() => onPlay(recording)}
            >
              Play your recording
            </Button>
            {fixed !== text && (
              <Button
                variant="outline"
                className="focus-visible:ring-ring"
                disabled={micOn}
                onClick={() => onPlay(fixed)}
              >
                Hear it corrected
              </Button>
            )}
          </>
        )}
      </div>
      {revealed && micOn && <p lang={l1}>{TEXT.noPlayback[l1]}</p>}
    </div>
  );
}

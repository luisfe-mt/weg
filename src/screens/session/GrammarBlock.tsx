import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Explanation as Text, GrammarPoint } from "@/content/types";
import { drillSet, isLoggedToday, type DrillCheck } from "@/engine/drills";
import { DrillForm } from "./grammar/DrillForm";
import { Explanation } from "./grammar/Explanation";
import { Feedback } from "./grammar/Feedback";
import { checkAnswer } from "./grammar/gaps";
import type { GrammarBlockProps } from "./types";
import { record } from "./record";

const NO_POINT: Text = { en: "There is no new grammar point today.", es: "Hoy no hay un punto de gramática nuevo." };
const NO_DRILLS: Text = { en: "This grammar point has no drills yet.", es: "Este punto todavía no tiene ejercicios." };
const NOT_SAVED: Text = {
  en: "A mistake could not be saved, so it is missing from your error list:",
  es: "No se pudo guardar un error, así que falta en tu lista de errores:",
};

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/** `grammar` is undefined once every point of the sublevel has been taught. */
type Props = Omit<GrammarBlockProps, "grammar"> & { grammar?: GrammarPoint };

/**
 * North star §6, module 2: the explanation, then the drills. Needs `services.clock` and
 * `services.errors`. Where the learner was in the drills is not stored, so a session that is
 * left and reopened starts this block again, with the same drills.
 */
export function GrammarBlock({ grammar, earlierGrammar, seed, l1, services, onDone }: Props) {
  const [drills] = useState(() => (grammar ? drillSet(grammar, earlierGrammar, seed) : []));
  /** -1 while the explanation is shown. */
  const [index, setIndex] = useState(-1);
  const [check, setCheck] = useState<DrillCheck>();
  const [right, setRight] = useState(0);
  const [saveError, setSaveError] = useState<string>();
  /** What was in the error log before this visit. Unread, it keeps no mistake from being logged. */
  const [earlier] = useState(() => services.errors.list().catch(() => []));

  if (!grammar) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p lang={l1} className="text-xl">
          {NO_POINT[l1]}
        </p>
        <Button
          size="lg"
          className="focus-visible:ring-ring"
          autoFocus
          onKeyDown={ignoreRepeat}
          onClick={() => onDone("No new grammar today")}
        >
          Finish block
        </Button>
      </div>
    );
  }

  const drill = drills[index];
  const last = index === drills.length - 1;

  function answer(values: string[]) {
    if (!drill) return;
    const result = checkAnswer(drill, values, services.clock);
    setCheck(result);
    if (result.verdict === "correct") setRight((n) => n + 1);
    // Stored at once, so that leaving the session loses nothing.
    else if (result.error) {
      const { error } = result;
      earlier
        .then((log) => (isLoggedToday(error, log, services.clock) ? undefined : record(services, () => services.errors.add([error]))))
        .catch((e: unknown) => setSaveError(String(e)));
    }
  }

  function next() {
    if (last) return onDone(`${drills.length} ${drills.length === 1 ? "drill" : "drills"}, ${right} right`);
    setCheck(undefined);
    setIndex(index + 1);
  }

  return (
    <div className="flex flex-col items-start gap-6">
      {!drill ? (
        <>
          <Explanation grammar={grammar} l1={l1} />
          {drills.length === 0 && (
            <p role="alert" lang={l1}>
              {NO_DRILLS[l1]}
            </p>
          )}
          <Button
            size="lg"
            className="focus-visible:ring-ring"
            onKeyDown={ignoreRepeat}
            onClick={() => (drills.length ? setIndex(0) : onDone("No drills today"))}
          >
            {drills.length ? "Start drills" : "Finish block"}
          </Button>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">
            Drill {index + 1} of {drills.length}
          </p>
          <DrillForm key={index} drill={drill} l1={l1} checked={check !== undefined} onCheck={answer} />
          {/* Always there, so that a screen reader announces what appears in it. */}
          <div role="status">{check && <Feedback check={check} l1={l1} />}</div>
          {check && (
            <Button size="lg" className="focus-visible:ring-ring" autoFocus onKeyDown={ignoreRepeat} onClick={next}>
              {last ? "Finish block" : "Next drill"}
            </Button>
          )}
        </>
      )}
      {saveError && (
        <p role="alert" lang={l1}>
          {NOT_SAVED[l1]} {saveError}
        </p>
      )}
    </div>
  );
}

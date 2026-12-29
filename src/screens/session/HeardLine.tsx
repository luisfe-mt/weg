// What the app heard of one shadowed line. The transcript comes first, then the words that differ
// (north star, section 7). Nothing here is a score.
import { Button } from "@/components/ui/button";
import type { Explanation } from "@/content/types";
import { compareWithLine, type MarkedWord } from "@/engine/compare-line";
import type { L1, Transcript } from "@/ports/ai-gateway";
import type { Recording } from "@/ports/speech";
import { failureOf } from "../provider-problem";
import { failureText, TEXT as TALK } from "../talk/messages";

/** A recording and what became of it. Neither field: it is being transcribed. */
export interface Take {
  recording: Recording;
  heard?: Transcript;
  failure?: { error: unknown };
}

const NEEDS_CONNECTION: Explanation = {
  en: "Writing down what you said needs a connection. You can play your recording and go on shadowing.",
  es: "Para escribir lo que has dicho hace falta conexión. Puedes escuchar tu grabación y seguir repitiendo.",
};
const OFFLINE_MODE: Explanation = {
  en: "Offline mode is on, so your recording was not sent and was not written down. You can turn it off in Settings. You can play your recording and go on shadowing.",
  es: "El modo sin conexión está activado, así que tu grabación no se ha enviado ni escrito. Puedes desactivarlo en Settings. Puedes escuchar tu grabación y seguir repitiendo.",
};
const UNSURE: Explanation = {
  en: "The app is not sure what it heard, so no word is marked. Record the line again if you like.",
  es: "La aplicación no está segura de lo que ha oído, así que no marca ninguna palabra. Graba la frase otra vez si quieres.",
};
const DIFFERS: Explanation = {
  en: "Words that differ from the line are underlined. The app may have heard wrong: play your recording to compare.",
  es: "Las palabras distintas de la frase están subrayadas. La aplicación puede haber oído mal: escucha tu grabación para comparar.",
};
const SAME: Explanation = {
  en: "The app heard the words of the line. This says nothing about your pronunciation.",
  es: "La aplicación ha oído las palabras de la frase. Esto no dice nada sobre tu pronunciación.",
};

/** Underlined, not coloured, and said aloud by a screen reader. */
function Words({ words }: { words: MarkedWord[] }) {
  return words.map(({ word, differs }, i) => (
    <span key={i}>
      {i > 0 && " "}
      {differs ? (
        <>
          <mark className="bg-transparent text-inherit underline decoration-wavy decoration-2 underline-offset-8">
            {word}
          </mark>
          <span lang="en" className="sr-only">
            {" "}
            (differs)
          </span>
        </>
      ) : (
        word
      )}
    </span>
  ));
}

function Result({ line, heard, l1 }: { line: string; heard: Transcript; l1: L1 }) {
  const text = heard.text.trim();
  if (!text) return <p lang={l1}>{TALK.empty[l1]}</p>;
  // "unknown" (the provider gave no numbers) is marked, under the warning that it may be wrong.
  const marks = heard.confidence === "unsure" ? undefined : compareWithLine(line, text);
  const differs = marks && [...marks.heard, ...marks.line].some((w) => w.differs);
  return (
    <>
      <h2 className="font-semibold">What the app heard</h2>
      <p lang="de" className="text-3xl" data-testid="heard">
        {marks ? <Words words={marks.heard} /> : text}
      </p>
      {marks?.line.some((w) => w.differs) && (
        <>
          <h2 className="font-semibold">Words of the line that were not heard</h2>
          <p lang="de" className="text-2xl" data-testid="missed">
            <Words words={marks.line} />
          </p>
        </>
      )}
      <p lang={l1}>{(marks ? (differs ? DIFFERS : SAME) : UNSURE)[l1]}</p>
    </>
  );
}

interface HeardLineProps {
  line: string;
  take: Take | undefined;
  l1: L1;
  onRetry(recording: Recording): void;
  onPlay(recording: Recording): void;
}

export function HeardLine({ line, take, l1, onRetry, onPlay }: HeardLineProps) {
  const why = take?.failure && failureOf(take.failure.error);
  return (
    // Always there, so that a screen reader announces what appears in it.
    <div aria-live="polite" className="flex flex-col items-start gap-3">
      {take && (
        <>
          {take.heard && <Result line={line} heard={take.heard} l1={l1} />}
          {!take.heard && !take.failure && <p lang={l1}>{TALK.transcribing[l1]}</p>}
          {/* Talk's offline message speaks of Talk, so shadowing has its own. */}
          {why === "offline" && <p lang={l1}>{OFFLINE_MODE[l1]}</p>}
          {take.failure && why !== "offline" && <p lang={l1}>{failureText(why)[l1]}</p>}
          {why === "provider-fault" && <p lang={l1}>{NEEDS_CONNECTION[l1]}</p>}
          <div className="flex gap-2" onMouseDown={(event) => event.preventDefault()}>
            {take.failure && (
              <Button className="focus-visible:ring-ring" onClick={() => onRetry(take.recording)}>
                Try again
              </Button>
            )}
            <Button variant="outline" className="focus-visible:ring-ring" onClick={() => onPlay(take.recording)}>
              Play your recording
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { Explanation } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import type { Recording, VoiceStatus } from "@/ports/speech";
import { useMic } from "../talk/useMic";
import { TEXT as MIC } from "../talk/messages";
import { HeardLine, type Take } from "./HeardLine";
import type { ShadowBlockProps } from "./types";

const SLOW = 0.8;

const NO_LINES: Explanation = {
  en: "There are no lines to repeat today.",
  es: "Hoy no hay frases para repetir.",
};
const HOW: Explanation = {
  en: "Listen, then say the line aloud.",
  es: "Escucha y di la frase en voz alta.",
};
// What happens to the sound, said before the learner records. The full text is in Settings.
const RECORDING: Explanation = {
  en: "You can record yourself; you do not have to. When you are online, the recording is sent to your AI provider, which writes down what you said. The recording stays on this computer too.",
  es: "Puedes grabarte, pero no es obligatorio. Cuando hay conexión, la grabación se envía a tu proveedor de IA, que escribe lo que has dicho. La grabación también se queda en este equipo.",
};
const FROM_EXAMPLES: Explanation = {
  en: "Today's lines are example sentences from your lessons.",
  es: "Las frases de hoy son ejemplos de tus lecciones.",
};
const CHECKING: Explanation = {
  en: "Checking for a voice. You can already read the line aloud.",
  es: "Buscando una voz. Ya puedes leer la frase en voz alta.",
};
const NO_AUDIO: Explanation = {
  en: "There is no model audio. Read each line aloud yourself.",
  es: "No hay audio de ejemplo. Lee cada frase en voz alta.",
};
const FAILING: Explanation = {
  en: "The voice is not working.",
  es: "La voz no funciona.",
};
const NOT_DOWNLOADED: Explanation = {
  en: "The voice has not been downloaded yet. You can download it here.",
  es: "La voz todavía no se ha descargado. Puedes descargarla aquí.",
};
const DOWNLOAD_FAILED: Explanation = {
  en: "The voice could not be downloaded. You can try again.",
  es: "No se pudo descargar la voz. Puedes intentarlo otra vez.",
};
const PLAY_FAILED: Explanation = {
  en: "The voice could not play this line. Read it aloud without the audio, or try again.",
  es: "La voz no pudo reproducir esta frase. Léela en voz alta sin audio o inténtalo otra vez.",
};

type Voice = VoiceStatus | { state: "checking" };

/** A held Enter key must not go on pressing the button. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/** A click leaves the focus on the line, so that Space and Enter keep their meaning there. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

function VoiceNotice({ voice, l1 }: { voice: Voice; l1: L1 }) {
  switch (voice.state) {
    case "ready":
      return <p>{HOW[l1]}</p>;
    case "checking":
      return <p>{CHECKING[l1]}</p>;
    case "needs-download":
      return (
        <>
          <p>{NOT_DOWNLOADED[l1]}</p>
          <p>{NO_AUDIO[l1]}</p>
        </>
      );
    case "no-voice":
      return (
        <>
          <p>{NO_AUDIO[l1]}</p>
          <p>{voice.help[l1]}</p>
        </>
      );
    case "unavailable":
      return (
        <>
          <p>{FAILING[l1]}</p>
          <p>{NO_AUDIO[l1]}</p>
        </>
      );
  }
}

/**
 * North star §6, module 4, shadowing: hear a line of today's text and say it aloud, and if wanted
 * record it and see what was heard. Only that last step needs `services.ai`. Neither the line
 * reached nor what was heard is stored, so a reopened session starts at the first line.
 */
export function ShadowBlock(props: ShadowBlockProps & { moreToCome?: boolean }) {
  const { lines, fromExamples, l1, services, paused, onDone, moreToCome } = props;
  const { speech } = services;
  const [voice, setVoice] = useState<Voice>({ state: "checking" });
  const [index, setIndex] = useState(0);
  const [playFailed, setPlayFailed] = useState(false);
  /** 0 to 1 while the voice is being fetched. */
  const [share, setShare] = useState<number>();
  const [downloadFailed, setDownloadFailed] = useState(false);
  /** Aborting it silences the line that is playing, or stops it from starting. */
  const sound = useRef<AbortController>(undefined);
  const lineRef = useRef<HTMLParagraphElement>(null);
  /** The last recording of this line. */
  const [take, setTake] = useState<Take>();
  /** Raised to disown a transcription under way: another recording or line has taken its place. */
  const asked = useRef(0);

  const line = lines[index];
  const last = index === lines.length - 1;
  const ready = voice.state === "ready";

  const stop = () => sound.current?.abort();
  const focusLine = () => lineRef.current?.focus();

  async function transcribe(recording: Recording) {
    const mine = ++asked.current;
    setTake({ recording });
    try {
      const heard = await services.ai.transcribe(recording, { language: "de" });
      if (mine === asked.current) setTake({ recording, heard });
    } catch (error) {
      if (mine === asked.current) setTake({ recording, failure: { error } });
    }
  }

  const mic = useMic(speech, (recording) => void transcribe(recording), "shadow");
  const micOn = mic.state === "starting" || mic.state === "recording";

  function toggleMic() {
    if (micOn) return void mic.stop();
    // What the speakers say, the microphone would record.
    stop();
    setPlayFailed(false);
    asked.current++;
    setTake(undefined);
    void mic.start();
  }

  useEffect(() => {
    speech.status().then(setVoice, () => setVoice({ state: "unavailable" }));
  }, [speech]);
  useEffect(focusLine, [index]);
  useEffect(() => {
    if (!paused) return;
    stop();
    mic.leave();
  }, [paused]);
  // Leaving the session. The microphone is switched off by useMic itself.
  useEffect(
    () => () => {
      stop();
      asked.current++;
    },
    [],
  );

  async function play(source: number | Recording) {
    // A number is the speed of the model voice.
    if (line === undefined || mic.isOn() || (typeof source === "number" && !ready)) return;
    stop();
    const { signal } = (sound.current = new AbortController());
    setPlayFailed(false);
    try {
      const clip = typeof source === "number" ? await speech.synthesize(line, source) : source;
      // Another line, Pause, a recording or leaving may have come first.
      if (!signal.aborted) await speech.play(clip, { signal });
    } catch {
      if (!signal.aborted) setPlayFailed(true);
    }
  }

  function next() {
    stop();
    mic.cancel();
    asked.current++;
    setTake(undefined);
    setPlayFailed(false);
    if (last) return onDone(`${lines.length} ${lines.length === 1 ? "line" : "lines"}`);
    setIndex(index + 1);
  }

  async function download() {
    focusLine();
    setDownloadFailed(false);
    setShare(0);
    try {
      await speech.download(setShare);
      setVoice(await speech.status());
    } catch {
      setDownloadFailed(true);
    }
    setShare(undefined);
  }

  // On the window, so the keys also work when nothing has the focus. No dependency list: the
  // handler must see the line and the voice of the latest render.
  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (paused || line === undefined) return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      // On a button, Space and Enter press that button.
      const onControl = event.target instanceof Element && event.target.closest("button, a, input, textarea, select");
      const act =
        key === "r" && ready
          ? () => play(SLOW)
          : key === " " && ready && !onControl
            ? () => play(1)
            : key === "s"
              ? toggleMic
              : key === "enter" && !onControl
                ? next
                : undefined;
      if (!act) return;
      event.preventDefault();
      if (!event.repeat) void act();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (line === undefined) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p lang={l1} className="text-xl">
          {NO_LINES[l1]}
        </p>
        <Button
          size="lg"
          className="focus-visible:ring-ring"
          autoFocus
          onKeyDown={ignoreRepeat}
          onClick={() => onDone("No lines to shadow")}
        >
          {moreToCome ? "Go to the conversation" : "Finish block"}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-6">
      {/* Always there, so that a screen reader announces what appears in it. */}
      <div role="status" lang={l1} className="flex flex-col gap-2">
        <VoiceNotice voice={voice} l1={l1} />
        <p>{RECORDING[l1]}</p>
        {micOn && <p>{MIC.recording[l1]}</p>}
        {mic.notice && <p>{MIC[mic.notice][l1]}</p>}
        {downloadFailed && <p>{DOWNLOAD_FAILED[l1]}</p>}
        {playFailed && <p>{PLAY_FAILED[l1]}</p>}
      </div>
      {voice.state === "needs-download" &&
        (share === undefined ? (
          <Button
            variant="outline"
            className="focus-visible:ring-ring"
            onKeyDown={ignoreRepeat}
            onClick={() => void download()}
          >
            Download voice ({voice.sizeMb} MB)
          </Button>
        ) : (
          <p className="text-muted-foreground">Downloading the voice: {Math.round(100 * share)}%</p>
        ))}
      {fromExamples && <p lang={l1}>{FROM_EXAMPLES[l1]}</p>}
      <p className="text-muted-foreground">
        Line {index + 1} of {lines.length}
      </p>
      {/* A new element for each line, so that a screen reader reads the one that gets the focus. */}
      <p
        key={index}
        ref={lineRef}
        tabIndex={-1}
        lang="de"
        className="rounded-sm text-4xl leading-snug focus-visible:outline-2 focus-visible:outline-ring"
      >
        {line}
      </p>
      <div className="flex flex-wrap gap-3" onMouseDown={keepFocus}>
        {ready && (
          <>
            <Button size="lg" className="focus-visible:ring-ring" onKeyDown={ignoreRepeat} onClick={() => void play(1)}>
              Listen (Space)
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="focus-visible:ring-ring"
              onKeyDown={ignoreRepeat}
              onClick={() => void play(SLOW)}
            >
              Slower (R)
            </Button>
          </>
        )}
        <Button
          size="lg"
          variant="outline"
          className="focus-visible:ring-ring"
          aria-pressed={micOn}
          onKeyDown={ignoreRepeat}
          onClick={toggleMic}
        >
          {micOn ? "Stop recording (S)" : "Record yourself (S)"}
        </Button>
        <Button size="lg" variant="outline" className="focus-visible:ring-ring" onKeyDown={ignoreRepeat} onClick={next}>
          {last ? (moreToCome ? "Finish shadowing (Enter)" : "Finish block (Enter)") : "Next line (Enter)"}
        </Button>
      </div>
      <HeardLine
        line={line}
        take={take}
        l1={l1}
        onRetry={(recording) => void transcribe(recording)}
        onPlay={(recording) => void play(recording)}
      />
      {/* #48, part 2: the sound hints (src/engine/sounds.ts, needs #45) go here. They are about the
          line, not the recording, so they show offline and without a microphone too. */}
    </div>
  );
}

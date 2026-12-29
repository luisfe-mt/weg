// The timed retell (north star, section 6, module 4): say today's text again in 60 to 90 seconds,
// check what was heard, then ask the Coach. The recording flow is Talk's.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Explanation, Sublevel } from "@/content/types";
import type { L1, Transcript } from "@/ports/ai-gateway";
import type { Recording } from "@/ports/speech";
import type { StoredText } from "@/ports/text-store";
import { failureOf } from "../../provider-problem";
import { RECORDING_SENT } from "../../recording-notice";
import { failureText, TEXT as TALK } from "../../talk/messages";
import { TurnHints } from "../../talk/TurnHints";
import { useMic } from "../../talk/useMic";
import { notSaved, once, record } from "../record";
import type { Services } from "../types";

export const MIN_SECONDS = 60;
export const MAX_SECONDS = 90;

const HOW: Explanation = {
  en: "Say in German what today's text was about. Speak for 60 to 90 seconds. The microphone stops at 90.",
  es: "Di en alemán de qué trataba el texto de hoy. Habla entre 60 y 90 segundos. El micrófono se para a los 90.",
};
const SHORT: Explanation = {
  en: "That was under 60 seconds. You can record again and say a little more.",
  es: "Han sido menos de 60 segundos. Puedes grabar otra vez y decir un poco más.",
};
const CHECK: Explanation = {
  en: "This is what the app heard. It may have heard wrong. Nothing is corrected until you use this text.",
  es: "Esto es lo que ha oído la aplicación. Puede haber oído mal. No se corrige nada hasta que uses este texto.",
};
const UNSURE: Explanation = {
  en: "The app is not sure what it heard. Read the text carefully, or record again.",
  es: "La aplicación no está segura de lo que ha oído. Lee bien el texto o graba otra vez.",
};
const OFFLINE: Explanation = {
  en: "Offline mode is on, so your recording was not sent and was not written down. You can turn it off in Settings.",
  es: "El modo sin conexión está activado, así que tu grabación no se ha enviado ni escrito. Puedes desactivarlo en Settings.",
};
const NOT_SAVED: Explanation = {
  en: "Your summary could not be saved.",
  es: "No se ha podido guardar tu resumen.",
};
const SAVE_UNSURE: Explanation = {
  en: "Weg does not know yet whether your summary was saved. Wait a moment and save it again. It is not saved twice.",
  es: "Weg todavía no sabe si se ha guardado tu resumen. Espera un momento y guárdalo otra vez. No se guarda dos veces.",
};

interface Take {
  recording: Recording;
  seconds: number;
  heard?: Transcript;
  failure?: { error: unknown };
}

interface RetellProps {
  text: StoredText;
  sublevel: Sublevel;
  l1: L1;
  services: Services;
  paused: boolean;
  /** A confirmed transcript has been saved. */
  onRetold(): void;
  /** There is a transcript on screen that is not saved, so leaving would lose it. */
  onUnsaved(unsaved: boolean): void;
}

export function Retell({ text, sublevel, l1, services, paused, onRetold, onUnsaved }: RetellProps) {
  const [take, setTake] = useState<Take>();
  const [used, setUsed] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [saveFailed, setSaveFailed] = useState<Explanation>();
  const write = useRef<() => Promise<void>>(undefined);
  const elapsed = useRef(0);
  /** Raised to disown a transcription under way. */
  const asked = useRef(0);
  const sound = useRef<AbortController>(undefined);

  async function transcribe(recording: Recording, length: number) {
    const mine = ++asked.current;
    const base = { recording, seconds: length };
    setTake(base);
    try {
      const heard = await services.ai.transcribe(recording, { language: "de" });
      if (mine === asked.current) setTake({ ...base, heard: { ...heard, text: heard.text.trim().normalize("NFC") } });
    } catch (error) {
      if (mine === asked.current) setTake({ ...base, failure: { error } });
    }
  }

  const mic = useMic(services.speech, (recording) => void transcribe(recording, elapsed.current), "retell");
  const micOn = mic.state === "starting" || mic.state === "recording";

  useEffect(() => {
    if (mic.state !== "recording") return;
    const timer = setInterval(() => {
      setSeconds(++elapsed.current);
      if (elapsed.current >= MAX_SECONDS) void mic.stop();
    }, 1000);
    return () => clearInterval(timer);
  }, [mic.state]);

  useEffect(() => {
    if (!paused) return;
    sound.current?.abort();
    mic.leave();
  }, [paused]);
  useEffect(
    () => () => {
      sound.current?.abort();
      asked.current++;
    },
    [],
  );

  function start() {
    sound.current?.abort();
    asked.current++;
    setTake(undefined);
    elapsed.current = 0;
    setSeconds(0);
    void mic.start();
  }

  async function play(source: Recording | string) {
    if (mic.isOn()) return;
    sound.current?.abort();
    const { signal } = (sound.current = new AbortController());
    try {
      const clip = typeof source === "string" ? await services.speech.synthesize(source) : source;
      if (!signal.aborted) await services.speech.play(clip, { signal });
    } catch {
      // The transcript and the fixes are on screen; a sound that fails takes nothing away.
    }
  }

  function save() {
    setSaveFailed(undefined);
    record(services, write.current!).then(onRetold, (e) => setSaveFailed(notSaved(e, NOT_SAVED, SAVE_UNSURE)));
  }

  function use(heard: string, recording: Recording) {
    setUsed(true);
    const attempt = {
      at: services.clock.now().toISOString(),
      sublevelId: sublevel.id,
      kind: "retell" as const,
      taskId: text.id,
      response: heard,
      audioPath: recording.path,
      feedback: null,
    };
    // `once`: saving again after the time limit waits for this save and makes no second one.
    write.current = once(async () => void (await services.attempts.save(attempt)));
    save();
  }

  const heard = take?.heard?.text;
  const why = take?.failure && failureOf(take.failure.error);
  const unsaved = !!heard && (!used || !!saveFailed);
  useEffect(() => onUnsaved(unsaved), [unsaved]);
  return (
    <div className="flex flex-col items-start gap-4">
      <p lang={l1}>{HOW[l1]}</p>
      <details>
        <summary className="cursor-pointer">Show the text</summary>
        <h3 lang="de" className="text-2xl font-semibold">
          {text.title}
        </h3>
        <p lang="de" className="text-xl whitespace-pre-wrap">
          {text.text}
        </p>
      </details>
      <div role="status" lang={l1} className="flex flex-col gap-2">
        {!used && <p>{RECORDING_SENT[l1]}</p>}
        {micOn && <p>{TALK.recording[l1]}</p>}
        {mic.notice && <p>{TALK[mic.notice][l1]}</p>}
        {take && !take.heard && !take.failure && <p>{TALK.transcribing[l1]}</p>}
        {why === "offline" ? <p>{OFFLINE[l1]}</p> : take?.failure && <p>{failureText(why)[l1]}</p>}
        {heard === "" && <p>{TALK.empty[l1]}</p>}
        {saveFailed && <p>{saveFailed[l1]}</p>}
      </div>
      {saveFailed && (
        <Button className="focus-visible:ring-ring" onClick={save}>
          Save again
        </Button>
      )}
      {micOn && <p className="text-muted-foreground">{seconds} seconds</p>}
      {heard && (
        <>
          <h3 className="font-semibold">What the app heard</h3>
          <p lang="de" className="text-2xl">
            {heard}
          </p>
          {!used && take!.heard!.confidence === "unsure" && <p lang={l1}>{UNSURE[l1]}</p>}
          {!used && take!.seconds < MIN_SECONDS && <p lang={l1}>{SHORT[l1]}</p>}
          {!used && <p lang={l1}>{CHECK[l1]}</p>}
        </>
      )}
      {used && heard ? (
        <TurnHints
          text={heard}
          askLabel="Ask the Coach"
          recording={take!.recording}
          sublevel={sublevel}
          l1={l1}
          services={services}
          scenarioWords={new Set(`${text.title} ${text.text}`.match(/\p{L}+/gu) ?? [])}
          micOn={false}
          onPlay={(source) => void play(source)}
        />
      ) : (
        <div className="flex flex-wrap gap-3">
          {heard && (
            <Button size="lg" className="focus-visible:ring-ring" onClick={() => use(heard, take!.recording)}>
              Use this
            </Button>
          )}
          {take?.failure && (
            <Button
              size="lg"
              className="focus-visible:ring-ring"
              onClick={() => void transcribe(take.recording, take.seconds)}
            >
              Try again
            </Button>
          )}
          {take && (
            <Button size="lg" variant="outline" className="focus-visible:ring-ring" onClick={() => void play(take.recording)}>
              Play your recording
            </Button>
          )}
          <Button
            size="lg"
            variant={take ? "outline" : "default"}
            className="focus-visible:ring-ring"
            aria-pressed={micOn}
            autoFocus
            onKeyDown={(event) => event.repeat && event.preventDefault()}
            onClick={() => (micOn ? void mic.stop() : start())}
          >
            {micOn ? "Stop" : take ? "Record again" : "Start retelling"}
          </Button>
        </div>
      )}
    </div>
  );
}

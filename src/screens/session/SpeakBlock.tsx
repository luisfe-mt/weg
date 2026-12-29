// The speaking block (north star, section 6, module 4): shadowing, then the retell of today's text,
// then on some days a role-play. One part at a time, so that their keys never meet.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Explanation } from "@/content/types";
import { shadowLines } from "@/engine/reading";
import { speakingParts } from "@/engine/speaking";
import type { StoredText } from "@/ports/text-store";
import { TalkPractice } from "../Talk";
import { settled } from "./record";
import { ShadowBlock } from "./ShadowBlock";
import { Retell } from "./speak/Retell";
import type { ShadowBlockProps } from "./types";

const NO_TALK_OFFLINE: Explanation = {
  en: "Offline mode is on, so there is no conversation today.",
  es: "El modo sin conexión está activado, así que hoy no hay conversación.",
};
const NOT_LOADED: Explanation = {
  en: "The rest of the speaking block could not be loaded.",
  es: "No se ha podido cargar el resto del bloque de expresión oral.",
};
const UNSAVED: Explanation = {
  en: "Your summary is not saved. If you go on now, it is discarded.",
  es: "Tu resumen no está guardado. Si sigues ahora, se descarta.",
};
const LOADING: Explanation = { en: "Loading…", es: "Cargando…" };

interface Loaded {
  text?: StoredText;
  conversation: boolean;
  /** A conversation would be due, but offline mode is on. */
  missed: boolean;
  failed?: boolean;
}

type Part = "shadowing" | "retell" | "conversation";

/** What was done, for the block's one-line summary. */
interface Done {
  shadowing?: string;
  retell?: boolean;
  conversation?: boolean;
}

export function SpeakBlock(props: ShadowBlockProps & { onSpoke?(): void }) {
  const { sublevel, l1, services, lines, fromExamples, paused, secondsDone, onDone, onSpoke } = props;
  const [loaded, setLoaded] = useState<Loaded>();
  const [index, setIndex] = useState(0);
  const done = useRef<Done>({});
  /** The retell holds a transcript that is not saved, and whether to ask about it is open. */
  const [unsaved, setUnsaved] = useState(false);
  const [asking, setAsking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ended = useRef(false);

  useEffect(() => {
    async function load(): Promise<Loaded> {
      await settled(services);
      const [offline, held, texts] = await Promise.all([
        services.settings.get("offlineMode"),
        services.attempts.list({ kind: "speaking" }),
        fromExamples ? [] : services.texts.list({ sublevelId: sublevel.id }),
      ]);
      // The text the lines come from is today's, also when it was made on an earlier day.
      const text = lines[0] ? texts.find((t) => shadowLines(t.text)[0] === lines[0]) : undefined;
      const day = { hasText: !!text, conversations: held.map((a) => a.at) };
      const parts = speakingParts({ ...day, offline: offline ?? false }, services.clock);
      // Resumed: what the earlier visit saved today is still part of this block.
      if (secondsDone > 0) {
        const today = services.clock.localDay().key;
        const isToday = (at: string) => services.clock.localDay(new Date(at)).key === today;
        done.current.conversation = held.some((a) => a.sublevelId === sublevel.id && isToday(a.at));
        // With a recording: the reading block saves its typed summary as a retell too.
        const retells = text ? await services.attempts.list({ sublevelId: sublevel.id, kind: "retell" }) : [];
        done.current.retell = retells.some((a) => a.audioPath && a.taskId === text?.id && isToday(a.at));
      }
      const due = speakingParts({ ...day, offline: false }, services.clock).conversation;
      return { text, conversation: parts.conversation, missed: due && !parts.conversation };
    }
    load().then(setLoaded, () => setLoaded({ conversation: false, missed: false, failed: true }));
  }, []);

  const parts: Part[] = [
    "shadowing",
    ...(loaded?.text ? (["retell"] as const) : []),
    ...(loaded?.conversation ? (["conversation"] as const) : []),
  ];
  const part = parts[index];
  // Said above the parts that do run, so that "Finish block" always finishes.
  const note = loaded?.failed ? NOT_LOADED : loaded?.missed ? NO_TALK_OFFLINE : undefined;
  const over = loaded && index >= parts.length;
  const next = () => {
    setUnsaved(false);
    setAsking(false);
    setIndex((i) => i + 1);
  };

  useEffect(() => {
    if (!over || paused || ended.current) return;
    ended.current = true;
    const { shadowing, retell, conversation } = done.current;
    onDone([shadowing, retell && "1 retell", conversation && "conversation"].filter(Boolean).join(", "));
  }, [over, paused]);
  useEffect(() => {
    if (index > 0) heading.current?.focus();
  }, [index, part]);

  const said = note && <p lang={l1}>{note[l1]}</p>;
  if (index === 0) {
    return (
      <div className="flex flex-col items-start gap-6">
        {said}
        <ShadowBlock
          {...props}
          moreToCome={parts.length > 1}
          onDone={(line) => {
            done.current.shadowing = line;
            next();
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-start gap-6">
      {said}
      {part === "retell" && loaded?.text && (
        <>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold">
            Retell the text
          </h2>
          <Retell
            text={loaded.text}
            sublevel={sublevel}
            l1={l1}
            services={services}
            paused={paused}
            onRetold={() => (done.current.retell = true)}
            onUnsaved={setUnsaved}
          />
          {asking && unsaved ? (
            <div className="flex flex-col items-start gap-3">
              <p role="alert" lang={l1}>
                {UNSAVED[l1]}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button className="focus-visible:ring-ring" autoFocus onClick={() => setAsking(false)}>
                  Keep my summary
                </Button>
                <Button variant="outline" className="focus-visible:ring-ring" onClick={next}>
                  Discard and go on
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="outline"
              className="focus-visible:ring-ring"
              onClick={() => (unsaved ? setAsking(true) : next())}
            >
              {parts.length > index + 1 ? "Go to the conversation" : "Finish block"}
            </Button>
          )}
        </>
      )}
      {part === "conversation" && (
        <>
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold">
            Conversation
          </h2>
          <TalkPractice
            services={services}
            sublevel={sublevel}
            l1={l1}
            paused={paused}
            inSession
            onSpoke={onSpoke}
            onTurn={() => (done.current.conversation = true)}
          />
          <Button variant="outline" className="focus-visible:ring-ring" onClick={next}>
            Finish block
          </Button>
        </>
      )}
      {!loaded && (
        <p role="status" lang={l1}>
          {LOADING[l1]}
        </p>
      )}
    </div>
  );
}

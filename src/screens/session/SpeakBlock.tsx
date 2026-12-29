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
  es: "No se ha podido cargar el resto del bloque de habla.",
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

export function SpeakBlock(props: ShadowBlockProps) {
  const { sublevel, l1, services, lines, fromExamples, paused, onDone } = props;
  const [loaded, setLoaded] = useState<Loaded>();
  const [index, setIndex] = useState(0);
  /** For the block's one-line summary. */
  const done = useRef(new Set<string>());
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
      const text = texts.find((t) => shadowLines(t.text)[0] === lines[0]);
      const day = { hasText: !!text, conversations: held.map((a) => a.at) };
      const parts = speakingParts({ ...day, offline: offline ?? false }, services.clock);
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
  // Stays on screen when there is something to say about what was left out.
  const note = loaded?.failed ? NOT_LOADED : loaded?.missed ? NO_TALK_OFFLINE : undefined;
  const over = loaded && index >= parts.length && !note;
  const next = () => setIndex((i) => i + 1);

  function finish() {
    if (ended.current) return;
    ended.current = true;
    onDone([...done.current].join(", "));
  }

  useEffect(() => {
    if (over && !paused) finish();
  }, [over, paused]);
  useEffect(() => {
    if (index > 0) heading.current?.focus();
  }, [index, part]);

  if (index === 0) {
    return (
      <ShadowBlock
        {...props}
        moreToCome={parts.length > 1}
        onDone={(line) => {
          done.current.add(line);
          next();
        }}
      />
    );
  }

  return (
    <div className="flex flex-col items-start gap-6">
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
            onRetold={() => done.current.add("1 retell")}
          />
          <Button variant="outline" className="focus-visible:ring-ring" onClick={next}>
            {parts.length > index + 1 ? "Go to the conversation" : "Finish block"}
          </Button>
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
            onTurn={() => done.current.add("conversation")}
          />
          <Button variant="outline" className="focus-visible:ring-ring" onClick={next}>
            Finish block
          </Button>
        </>
      )}
      {!part && (
        <>
          <p role="status" lang={l1}>
            {note ? note[l1] : LOADING[l1]}
          </p>
          {note && (
            <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={finish}>
              Finish block
            </Button>
          )}
        </>
      )}
    </div>
  );
}

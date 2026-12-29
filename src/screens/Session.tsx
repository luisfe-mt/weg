import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { L1 } from "@/ports/ai-gateway";
import { GrammarBlock } from "./session/GrammarBlock";
import { ReadBlock } from "./session/ReadBlock";
import { SpeakBlock } from "./session/SpeakBlock";
import { SrsBlock } from "./session/SrsBlock";
import { WriteBlock } from "./session/WriteBlock";
import { BLOCK_TITLES, type BlockProps, type Lesson, type Services } from "./session/types";
import { useBlockVisit } from "./session/useBlockVisit";
import { useShadowLines } from "./session/useShadowLines";

const NOT_SAVED = {
  en: "Your progress could not be saved, so some of this session may be missing:",
  es: "No se ha podido guardar tu progreso, así que puede faltar parte de esta sesión:",
};

const NO_LESSON = {
  failed: { en: "Today's session could not be built.", es: "No se ha podido preparar la sesión de hoy." },
  loading: { en: "Loading today's session…", es: "Cargando la sesión de hoy…" },
  notConnected: {
    en: "No session is planned yet: storage is not connected.",
    es: "Todavía no hay ninguna sesión: el almacenamiento no está conectado.",
  },
};

const KEPT = {
  en: "What you have done today is kept, and you can go on from Today. A block you have not finished may start again from its beginning. A reading summary you typed but did not save is lost if you close Weg.",
  es: "Lo que has hecho hoy se guarda y puedes seguir desde Today. Un bloque sin terminar puede empezar otra vez desde el principio. Si cierras Weg, se pierde el resumen de lectura que hayas escrito y no guardado.",
};

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: ReactKeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

interface SessionProps {
  lesson?: Lesson;
  services?: Services;
  /** Why today's lesson could not be built. */
  error?: string;
  onExit(): void;
}

/** Full screen, one block at a time (north star, section 5). */
export function Session({ lesson, services, error, onExit }: SessionProps) {
  if (!error && lesson && services) return <Run lesson={lesson} services={services} onExit={onExit} />;
  return <NoLesson services={services} error={error} onExit={onExit} />;
}

/** In both languages until the learner has chosen one, as on Today. */
function NoLesson({ services, error, onExit }: Omit<SessionProps, "lesson">) {
  const [l1, setL1] = useState<L1>();
  useEffect(() => {
    // A setting that cannot be read leaves both languages.
    services?.settings.get("explanationLanguage").then(setL1, () => {});
  }, [services]);
  const say = (id: keyof typeof NO_LESSON) =>
    (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
      <p key={lang} lang={lang}>
        {NO_LESSON[id][lang]}
      </p>
    ));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-start justify-center gap-4 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Session</h1>
      {error ? (
        <div role="alert">
          {say("failed")}
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
      ) : services ? (
        <div role="status">{say("loading")}</div>
      ) : (
        say("notConnected")
      )}
      <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={onExit}>
        Back to Today
      </Button>
    </main>
  );
}

function Run({ lesson, services, onExit }: { lesson: Lesson; services: Services; onExit(): void }) {
  const { blocks } = lesson.plan;
  // A resumed plan marks the finished blocks, so start at the first open one.
  const [index, setIndex] = useState(() => {
    const open = blocks.findIndex((b) => !b.done);
    return open === -1 ? blocks.length : open;
  });
  /** Summary lines of the finished blocks, by block index, also those from before a Resume. */
  const [lines, setLines] = useState<Record<string, string>>(
    () => (lesson.progress?.day === lesson.plan.day && lesson.progress.summaries) || {},
  );
  const [shadowLines, setShadowLines] = useState(lesson.shadowLines);
  const [paused, setPaused] = useState(false);
  const focusBeforePause = useRef<HTMLElement | null>(null);
  /** The block on screen waits on a question: no time counts, but the screen is not paused. */
  const [held, setHeld] = useState(false);

  const block = blocks[index];
  const line = lines[index];
  const running = block !== undefined && line === undefined;
  const speak = useShadowLines(lesson, services, shadowLines, running && block.kind === "speak");
  const visit = useBlockVisit(lesson, services, {
    index,
    running,
    paused: paused || held,
    shadowLines,
    canSpeak: speak.lines?.length !== 0,
    summaries: lines,
  });

  // The reading block keeps the first function it is given, so this one must not change.
  const textArrived = useRef(visit.textArrived);
  textArrived.current = visit.textArrived;
  const takeLines = useCallback((handed: string[]) => {
    textArrived.current();
    setShadowLines(handed);
  }, []);

  function pause() {
    focusBeforePause.current = document.activeElement as HTMLElement | null;
    setPaused(true);
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented || !running) return;
      if (paused) setPaused(false);
      else pause();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paused, running]);

  // After the block is visible again, put the cursor back where the learner was.
  useEffect(() => {
    if (!paused) focusBeforePause.current?.focus();
  }, [paused]);

  // Progress from another day belongs to another plan.
  const resumed = lesson.progress?.day === lesson.plan.day ? lesson.progress : undefined;
  const finished = index + (line === undefined ? 0 : 1);
  const props: BlockProps | undefined = block && {
    block,
    plan: lesson.plan,
    sublevel: lesson.sublevel,
    l1: lesson.l1,
    services,
    paused,
    onHold: setHeld,
    secondsDone: resumed && resumed.blockIndex === index ? resumed.secondsDone : 0,
    onDone: (summary) => {
      visit.done(summary);
      setLines((all) => ({ ...all, [index]: summary }));
    },
  };

  function renderBlock(shared: BlockProps) {
    switch (shared.block.kind) {
      case "srs":
        return <SrsBlock {...shared} />;
      case "grammar":
        return (
          <GrammarBlock {...shared} grammar={lesson.grammar} earlierGrammar={lesson.earlierGrammar} seed={lesson.seed} />
        );
      case "input": {
        // With every point taught, the text goes on using the last one.
        const grammar = lesson.grammar ?? lesson.earlierGrammar.at(-1);
        return <ReadBlock {...shared} grammar={grammar!} onShadowLines={takeLines} />;
      }
      case "speak":
        return speak.lines && <SpeakBlock {...shared} lines={speak.lines} fromExamples={speak.fromExamples} onSpoke={visit.spoke} />;
      case "write":
        return <WriteBlock {...shared} />;
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Progress
        value={blocks.length ? (100 * finished) / blocks.length : 0}
        aria-label="Session progress"
        className="h-1 rounded-none *:transition-none"
      />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-8">
        {block && props ? (
          <>
            <header className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-3xl font-semibold tracking-tight">{BLOCK_TITLES[block.kind]}</h1>
                <p className="text-muted-foreground">
                  Block {index + 1} of {blocks.length}, {block.minutes} min
                </p>
              </div>
              {/* Hidden, not removed, so Resume can give the focus back to it. */}
              {running && (
                <Button
                  variant="outline"
                  className="focus-visible:ring-ring"
                  hidden={paused}
                  // A click leaves the focus in the block, so that Resume puts it back there.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={pause}
                >
                  Pause (Esc)
                </Button>
              )}
            </header>
            {paused && (
              <section aria-label="Paused" className="flex flex-col items-start gap-4">
                <p className="text-xl">Paused</p>
                <div className="flex gap-3">
                  <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => setPaused(false)}>
                    Resume
                  </Button>
                  <Button size="lg" variant="outline" className="focus-visible:ring-ring" onClick={onExit}>
                    Leave session
                  </Button>
                </div>
                <p lang={lesson.l1}>{KEPT[lesson.l1]}</p>
              </section>
            )}
            {line === undefined ? (
              <div key={index} hidden={paused}>
                {renderBlock(props)}
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4">
                <p role="status" className="text-xl">
                  {line}
                </p>
                <Button
                  size="lg"
                  className="focus-visible:ring-ring"
                  autoFocus
                  onKeyDown={ignoreRepeat}
                  onClick={() => setIndex(index + 1)}
                >
                  Continue
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight">Session done</h1>
            <ul className="flex flex-col gap-2 text-lg">
              {/* A session begun with an earlier version has no line for what was finished then. */}
              {blocks.map((b, i) => (
                <li key={i}>{`${BLOCK_TITLES[b.kind]}: ${lines[i] ?? "done"}`}</li>
              ))}
            </ul>
            <Button
              size="lg"
              className="self-start focus-visible:ring-ring"
              autoFocus
              onKeyDown={ignoreRepeat}
              onClick={onExit}
            >
              Back to Today
            </Button>
          </>
        )}
        {visit.saveError && (
          <div role="alert">
            <p lang={lesson.l1}>{NOT_SAVED[lesson.l1]}</p>
            <p className="text-sm text-muted-foreground">{visit.saveError}</p>
          </div>
        )}
      </main>
    </div>
  );
}

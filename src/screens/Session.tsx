import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { BlockKind } from "@/ports/session";
import { GrammarBlock } from "./session/GrammarBlock";
import { ReadBlock } from "./session/ReadBlock";
import { ShadowBlock } from "./session/ShadowBlock";
import { SrsBlock } from "./session/SrsBlock";
import { WriteBlock } from "./session/WriteBlock";
import type { BlockProps, Lesson, Services } from "./session/types";

const TITLES: Record<BlockKind, string> = {
  srs: "Words",
  grammar: "Grammar",
  input: "Reading",
  speak: "Speaking",
  write: "Writing",
};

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
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-start justify-center gap-4 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Session</h1>
      {error ? (
        <p role="alert">Today's session could not be built: {error}</p>
      ) : (
        <p>No session is planned yet. The session planner is not connected.</p>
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
  /** Summary lines of the blocks finished in this run, by block index. */
  const [lines, setLines] = useState<Record<number, string>>({});
  const [shadowLines, setShadowLines] = useState(lesson.shadowLines);
  const [paused, setPaused] = useState(false);
  const focusBeforePause = useRef<HTMLElement | null>(null);

  const block = blocks[index];
  const line = lines[index];
  const running = block !== undefined && line === undefined;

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
    secondsDone: resumed && resumed.blockIndex === index ? resumed.secondsDone : 0,
    onDone: (summary) => setLines((all) => ({ ...all, [index]: summary })),
  };

  function renderBlock(shared: BlockProps) {
    switch (shared.block.kind) {
      case "srs":
        return <SrsBlock {...shared} />;
      case "grammar":
        return (
          <GrammarBlock {...shared} grammar={lesson.grammar} earlierGrammar={lesson.earlierGrammar} seed={lesson.seed} />
        );
      case "input":
        return <ReadBlock {...shared} grammar={lesson.grammar} onShadowLines={setShadowLines} />;
      case "speak":
        return <ShadowBlock {...shared} lines={shadowLines} />;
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
                <h1 className="text-3xl font-semibold tracking-tight">{TITLES[block.kind]}</h1>
                <p className="text-muted-foreground">
                  Block {index + 1} of {blocks.length}, {block.minutes} min
                </p>
              </div>
              {/* Hidden, not removed, so Resume can give the focus back to it. */}
              {running && (
                <Button variant="outline" className="focus-visible:ring-ring" hidden={paused} onClick={pause}>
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
                <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => setIndex(index + 1)}>
                  Continue
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <h1 className="text-3xl font-semibold tracking-tight">Session done</h1>
            <ul className="flex flex-col gap-2 text-lg">
              {blocks.map((b, i) => lines[i] !== undefined && <li key={i}>{`${TITLES[b.kind]}: ${lines[i]}`}</li>)}
            </ul>
            <Button size="lg" className="self-start focus-visible:ring-ring" autoFocus onClick={onExit}>
              Back to Today
            </Button>
          </>
        )}
      </main>
    </div>
  );
}

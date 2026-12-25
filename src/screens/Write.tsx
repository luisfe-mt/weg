import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { Sublevel, WriteTask } from "@/content/types";
import { currentSublevel, isWritten } from "@/engine/lesson";
import type { L1 } from "@/ports/ai-gateway";
import { record, settled } from "./session/record";
import { recover } from "./session/recover";
import type { Services } from "./session/types";
import { TEXT } from "./write/messages";
import { Practice } from "./write/Practice";

interface Loaded {
  sublevel: Sublevel;
  chosen: boolean;
  l1?: L1;
  /** The tasks not yet written. */
  open: WriteTask[];
}

async function load(services: Services): Promise<Loaded> {
  // What a closed window cut off, here or in the session, is put right before anything overwrites it.
  await record(services, () => recover(services));
  await settled(services);
  const [storedId, l1] = await Promise.all([
    services.settings.get("currentSublevelId"),
    services.settings.get("explanationLanguage"),
  ]);
  const sublevel = currentSublevel(listSublevels(), storedId);
  const attempts = await services.attempts.list({ sublevelId: sublevel.id, kind: "writing" });
  const done = new Set(attempts.filter(isWritten).map((a) => a.taskId));
  return { sublevel, chosen: storedId !== undefined, l1, open: sublevel.writeTasks.filter((t) => !done.has(t.id)) };
}

/** Both languages until the learner has chosen one. */
function Explain({ id, l1 }: { id: keyof typeof TEXT; l1?: L1 }) {
  return (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

const size = (min: number, max: number | undefined, minutes: number) =>
  `${max === undefined ? `at least ${min}` : `${min} to ${max}`} words, ${minutes} min`;

/** Extra writing practice (north star, section 5), outside the daily session. */
export function Write({ services }: { services?: Services }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [failure, setFailure] = useState<"unreadable" | "sublevelUnreadable">();
  const [picked, setPicked] = useState<WriteTask>();
  /** The closing line of the task written last. */
  const [line, setLine] = useState<string>();
  /** Counts the finished tasks and the presses of "Try again": both load afresh. */
  const [reads, setReads] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!services) return;
    let gone = false;
    load(services).then(
      (result) => !gone && setLoaded(result),
      (e: unknown) => {
        const damaged = e instanceof Error && e.name === "MalformedRowError";
        if (!gone) setFailure(damaged ? "sublevelUnreadable" : "unreadable");
      },
    );
    return () => {
      gone = true;
    };
  }, [services, reads]);

  // After a task, the list is where the focus belongs: the button that was pressed is gone.
  useEffect(() => {
    if (line !== undefined && loaded) heading.current?.focus();
  }, [line, loaded]);

  const reload = () => {
    setLoaded(undefined);
    setFailure(undefined);
    setReads((n) => n + 1);
  };

  const l1 = loaded?.l1;
  const gateTasks = loaded?.sublevel.gate.tasks.filter((t) => t.skill === "writing") ?? [];

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-8">
      <h1
        ref={heading}
        tabIndex={-1}
        className="rounded-sm text-3xl font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-ring"
      >
        Write
      </h1>
      {!services ? (
        <Explain id="notConnected" />
      ) : failure ? (
        <>
          <div role="alert">
            <Explain id={failure} />
          </div>
          <Button size="lg" className="self-start focus-visible:ring-ring" onClick={reload}>
            Try again
          </Button>
        </>
      ) : !loaded ? (
        <div role="status">
          <Explain id="loading" />
        </div>
      ) : picked ? (
        <Practice
          services={services}
          sublevel={loaded.sublevel}
          task={picked}
          // English until the learner chooses, as in the session.
          l1={l1 ?? "en"}
          onDone={(summary) => {
            setPicked(undefined);
            setLine(summary);
            reload();
          }}
        />
      ) : (
        <>
          {line !== undefined && <p role="status">Practice done: {line}</p>}
          <Explain id="about" l1={l1} />
          {!loaded.chosen && <Explain id="noSublevel" l1={l1} />}
          <h2 className="text-2xl font-semibold">Practice tasks, {loaded.sublevel.id}</h2>
          {loaded.open.length === 0 ? (
            <Explain id="allDone" l1={l1} />
          ) : (
            <ul aria-label="Practice tasks" className="flex flex-col gap-2">
              {loaded.open.map((task) => (
                <li key={task.id}>
                  <Button
                    variant="outline"
                    className="h-auto w-full flex-col items-start text-left whitespace-normal focus-visible:ring-ring"
                    onClick={() => {
                      setLine(undefined);
                      setPicked(task);
                    }}
                  >
                    <span lang="de" className="text-xl">
                      {task.format}: {loaded.sublevel.themes.find((t) => t.id === task.theme)?.title.de}
                    </span>
                    <span className="text-muted-foreground">{size(task.minWords, task.maxWords, task.minutes)}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {gateTasks.length > 0 && (
            <section aria-labelledby="gate-form" className="flex flex-col gap-2">
              <h2 id="gate-form" className="text-2xl font-semibold">
                Gate writing format (practice)
              </h2>
              <Explain id="gate" l1={l1} />
              <ul aria-label="Gate writing format" className="flex flex-col gap-1">
                {gateTasks.map((task) => (
                  <li key={task.id}>
                    <span lang="de">{task.format}</span>
                    {`, ${size(task.wordCount.min, task.wordCount.max, task.minutes)}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

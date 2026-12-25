// The gate test (north star section 6, module 6). This part takes the answers; scoring comes next.
// What opens the gate and in which order the tasks run is the engine's (src/engine/gate.ts).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { Sublevel } from "@/content/types";
import { gateState, maySitAgain, nextTask, type TimedTask } from "@/engine/gate";
import { learningPath } from "@/engine/path";
import type { L1 } from "@/ports/ai-gateway";
import { settled } from "./session/record";
import type { Services } from "./session/types";
import { sittingFor, type Sitting } from "./gate/sitting";
import { Task } from "./gate/Task";
import { Explain } from "./gate/text";
import { Transcripts } from "./gate/Transcripts";

interface Loaded {
  l1?: L1;
  /** Absent once the last gate is passed. */
  sublevel?: Sublevel;
  open: boolean;
  hours: { done: number; needed: number };
  voiceReady: boolean;
}

async function read(services: Services) {
  await settled(services);
  const [storedId, l1, ledger, results, voice] = await Promise.all([
    services.settings.get("currentSublevelId"),
    services.settings.get("explanationLanguage"),
    services.ledger.list(),
    services.gates.list(),
    services.speech.status(),
  ]);
  const sublevel = learningPath({ sublevels: listSublevels(), storedId, results, ledger, clock: services.clock }).current;
  const state = sublevel && gateState(sublevel, ledger, services.clock);
  const loaded: Loaded = {
    l1,
    sublevel,
    open: state?.open ?? false,
    hours: {
      done: Math.floor((state?.totalSeconds ?? 0) / 3600),
      needed: Math.ceil((state?.requiredSeconds ?? 0) / 3600),
    },
    voiceReady: voice.state === "ready",
  };
  const sitting = sublevel && (await sittingFor(services, sublevel.id, sublevel.gate.id));
  return { loaded, sitting };
}

export function Gate({ services }: { services?: Services }) {
  const [shown, setShown] = useState<{ loaded: Loaded; sitting?: Sitting }>();
  const [unreadable, setUnreadable] = useState(false);

  useEffect(() => {
    if (!services) return;
    let gone = false;
    read(services).then(
      (result) => !gone && setShown(result),
      () => !gone && setUnreadable(true),
    );
    return () => {
      gone = true;
    };
  }, [services]);

  if (!services) {
    return (
      <Page>
        <Explain id="notConnected" />
      </Page>
    );
  }
  if (unreadable) {
    return (
      <Page>
        <div role="alert">
          <Explain id="unreadable" />
        </div>
      </Page>
    );
  }
  if (!shown) {
    return (
      <Page>
        <p role="status">Loading…</p>
      </Page>
    );
  }

  const { loaded, sitting } = shown;
  const { l1, sublevel } = loaded;
  if (!sublevel || !sitting || !loaded.open) {
    return (
      <Page>
        <Explain id="locked" l1={l1} />
        {sublevel && (
          <p className="text-lg">
            {sublevel.id}: {loaded.hours.done} of {loaded.hours.needed} hours
          </p>
        )}
      </Page>
    );
  }
  return <Open services={services} sitting={sitting} sublevel={sublevel} l1={l1} voiceReady={loaded.voiceReady} />;
}

function Open({
  services,
  sitting,
  sublevel,
  l1,
  voiceReady,
}: {
  services: Services;
  sitting: Sitting;
  sublevel: Sublevel;
  l1?: L1;
  voiceReady: boolean;
}) {
  const { run, take, unsaved } = useSyncExternalStore(sitting.subscribe, sitting.get);
  const [micProblem, setMicProblem] = useState(false);
  const [checking, setChecking] = useState(false);
  const here = useRef(true);

  // Leaving the screen, or hiding the window, switches the microphone off and keeps the take.
  useEffect(() => {
    here.current = true;
    const onHidden = () => {
      if (document.visibilityState === "hidden") void sitting.stopTake();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      here.current = false;
      document.removeEventListener("visibilitychange", onHidden);
      void sitting.stopTake();
    };
  }, [sitting]);

  const handedIn = Object.keys(run.tasks).filter((id) => run.tasks[id]!.handedInAt);
  const next = nextTask(sublevel.gate, handedIn);
  const current = next && run.tasks[next.task.id];
  const needsVoice = next?.task.skill === "listening" && !voiceReady;

  const start = async ({ task }: TimedTask) => {
    setMicProblem(false);
    if (task.skill === "speaking") {
      setChecking(true);
      const works = await sitting.checkMicrophone();
      setChecking(false);
      if (!here.current) return;
      if (!works) return setMicProblem(true);
    }
    sitting.update(task.id, (r) => r);
  };

  return (
    <Page>
      {unsaved && (
        <div role="alert">
          <Explain id="unsaved" l1={l1} />
        </div>
      )}
      {next && !current && (
        <>
          <Explain id="about" l1={l1} />
          <p className="text-lg">
            Task {handedIn.length + 1} of {sublevel.gate.tasks.length}: <span lang="de">{next.task.format}</span> (
            {next.task.minutes} minutes)
          </p>
          {needsVoice && (
            <div role="alert">
              <Explain id="noVoice" l1={l1} />
            </div>
          )}
          {micProblem && (
            <div role="alert">
              <Explain id="micCheck" l1={l1} />
            </div>
          )}
          <Button size="lg" autoFocus disabled={needsVoice || checking} onClick={() => void start(next)}>
            Start task
          </Button>
        </>
      )}
      {next && current && (
        <Task
          key={next.task.id}
          task={next.task}
          run={current}
          services={services}
          l1={l1}
          take={take}
          onChange={(change) => sitting.update(next.task.id, change)}
          onRecord={() => void sitting.startTake(next.task.id)}
          onStop={() => void sitting.stopTake()}
          onDropTake={sitting.dropTake}
          onHandIn={() => void sitting.handIn(next.task)}
        />
      )}
      {!next && <Explain id="finished" l1={l1} />}
      {maySitAgain(sublevel.gate, run.tasks) && (
        <>
          <Explain id="again" l1={l1} />
          <Button size="lg" variant="outline" onClick={sitting.restart}>
            Start a new sitting
          </Button>
        </>
      )}
      {/* Also after the hand-in: saying yes or no changes no answer, so it buys no time. */}
      {Object.entries(run.tasks).map(
        ([taskId, task]) =>
          task.recordings && (
            <Transcripts
              key={taskId}
              recordings={task.recordings}
              l1={l1}
              onConfirm={(path, confirmed) => sitting.patchRecording(taskId, path, { confirmed })}
              onTranscribe={(path) => sitting.transcribe(taskId, path)}
            />
          ),
      )}
    </Page>
  );
}

/** The frame every state of this screen shares. */
function Page({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Gate</h1>
      {children}
    </main>
  );
}

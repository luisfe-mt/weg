// The gate test (north star section 6, module 6). This part takes the answers; scoring comes next.
// What opens the gate and in which order the tasks run is the engine's (src/engine/gate.ts).
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { GateTask, Sublevel } from "@/content/types";
import { gateState, nextTask } from "@/engine/gate";
import { learningPath } from "@/engine/path";
import type { L1 } from "@/ports/ai-gateway";
import type { GateRecording, GateRun, GateTaskRun } from "@/ports/session";
import { record, settled } from "./session/record";
import type { Services } from "./session/types";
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
  const [storedId, l1, ledger, results, stored, voice] = await Promise.all([
    services.settings.get("currentSublevelId"),
    services.settings.get("explanationLanguage"),
    services.ledger.list(),
    services.gates.list(),
    services.settings.get("gateRun"),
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
  const run: GateRun | undefined =
    sublevel && stored?.gateId === sublevel.gate.id
      ? stored
      : sublevel && { sublevelId: sublevel.id, gateId: sublevel.gate.id, tasks: {} };
  return { loaded, run };
}

export function Gate({ services }: { services?: Services }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [run, setRun] = useState<GateRun>();
  const [problem, setProblem] = useState<"unreadable" | "unsaved">();
  // Recordings and transcripts arrive later than the render that asked for them.
  const latest = useRef<GateRun>(undefined);
  const handingIn = useRef(new Set<string>());

  useEffect(() => {
    if (!services) return;
    let gone = false;
    read(services).then(
      (result) => {
        if (gone) return;
        latest.current = result.run;
        setRun(result.run);
        setLoaded(result.loaded);
      },
      () => !gone && setProblem("unreadable"),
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
  if (problem === "unreadable") {
    return (
      <Page>
        <div role="alert">
          <Explain id="unreadable" />
        </div>
      </Page>
    );
  }
  if (!loaded) {
    return (
      <Page>
        <p role="status">Loading…</p>
      </Page>
    );
  }

  const { l1, sublevel } = loaded;
  if (!sublevel || !run || !loaded.open) {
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

  const update = (taskId: string, change: (task: GateTaskRun) => GateTaskRun) => {
    const now = latest.current!;
    const task = change(now.tasks[taskId] ?? { startedAt: services.clock.now().toISOString() });
    const next = { ...now, tasks: { ...now.tasks, [taskId]: task } };
    latest.current = next;
    setRun(next);
    record(services, () => services.settings.set("gateRun", next), "gateRun").catch(() => setProblem("unsaved"));
  };

  const patchRecording = (taskId: string, path: string, patch: Partial<GateRecording>) =>
    update(taskId, (task) => ({
      ...task,
      recordings: task.recordings?.map((r) => (r.path === path ? { ...r, ...patch } : r)),
    }));

  const transcribe = (taskId: string, path: string) => {
    services.ai.transcribe({ path }, { language: "de" }).then(
      ({ text, confidence = "unknown" }) => patchRecording(taskId, path, { text, confidence }),
      // Nothing to store: the take stays without a transcript and can be asked for again.
      () => {},
    );
  };

  const handIn = async (task: GateTask) => {
    if (handingIn.current.has(task.id) || latest.current!.tasks[task.id]?.handedInAt) return;
    handingIn.current.add(task.id);
    const answer = latest.current!.tasks[task.id]!;
    const at = services.clock.now().toISOString();
    const attempt = { at, sublevelId: sublevel.id, taskId: task.id, feedback: null };
    try {
      // A human rater reads the answers from here. Keyed answers have no attempt kind.
      if (task.skill === "writing" && answer.text?.trim()) {
        await services.attempts.save({ ...attempt, kind: "writing", response: answer.text });
      }
      for (const { path, text = "" } of answer.recordings ?? []) {
        await services.attempts.save({ ...attempt, kind: "speaking", response: text, audioPath: path });
      }
      update(task.id, (r) => ({ ...r, handedInAt: at }));
      setProblem(undefined);
    } catch {
      setProblem("unsaved");
    } finally {
      handingIn.current.delete(task.id);
    }
  };

  const handedIn = Object.keys(run.tasks).filter((id) => run.tasks[id]!.handedInAt);
  const next = nextTask(sublevel.gate, handedIn);
  const current = next && run.tasks[next.task.id];
  const needsVoice = next?.task.skill === "listening" && !loaded.voiceReady;

  return (
    <Page>
      {problem === "unsaved" && (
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
          <Button size="lg" autoFocus disabled={needsVoice} onClick={() => update(next.task.id, (r) => r)}>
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
          onChange={(change) => update(next.task.id, change)}
          onRecorded={(path) => {
            update(next.task.id, (r) => ({ ...r, recordings: [...(r.recordings ?? []), { path }] }));
            transcribe(next.task.id, path);
          }}
          onHandIn={() => void handIn(next.task)}
        />
      )}
      {!next && <Explain id="finished" l1={l1} />}
      {/* Also after the hand-in: saying yes or no changes no answer, so it buys no time. */}
      {Object.entries(run.tasks).map(
        ([taskId, task]) =>
          task.recordings && (
            <Transcripts
              key={taskId}
              recordings={task.recordings}
              l1={l1}
              onConfirm={(path, confirmed) => patchRecording(taskId, path, { confirmed })}
              onTranscribe={(path) => transcribe(taskId, path)}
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

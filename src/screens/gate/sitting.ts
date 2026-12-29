// The one copy of a sitting while the app runs. A transcript, a recording or a hand-in can finish
// after its screen is gone, so every change is made to this copy, never to what a screen last saw.
import type { GateTask } from "@/content/types";
import type { GateRecording, GateRun, GateTaskRun } from "@/ports/session";
import type { ActiveRecording } from "@/ports/speech";
import { record, settled } from "../session/record";
import type { Services } from "../session/types";

/** "failed": the take could not be saved and is still held, to be saved again. */
export type TakePhase = "idle" | "starting" | "recording" | "saving" | "failed";

export interface Snapshot {
  run: GateRun;
  take: TakePhase;
  unsaved: boolean;
}

export type Sitting = ReturnType<typeof create>;

const sittings = new WeakMap<Services, Sitting>();

export async function sittingFor(services: Services, sublevelId: string, gateId: string): Promise<Sitting> {
  await settled(services);
  const held = sittings.get(services);
  if (held?.get().run.gateId === gateId) return held;
  const stored = await services.settings.get("gateRun");
  // Another screen may have made it while this one was reading.
  const made = sittings.get(services);
  if (made?.get().run.gateId === gateId) return made;
  const sitting = create(services, stored?.gateId === gateId ? stored : { sublevelId, gateId, tasks: {} });
  sittings.set(services, sitting);
  return sitting;
}

function create(services: Services, first: GateRun) {
  let snapshot: Snapshot = { run: first, take: "idle", unsaved: false };
  const listeners = new Set<() => void>();
  const change = (next: Partial<Snapshot>) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((listener) => listener());
  };

  const save = (run: GateRun) => {
    change({ run });
    record(services, () => services.settings.set("gateRun", run), "gateRun").catch(() => change({ unsaved: true }));
  };

  const update = (taskId: string, apply: (task: GateTaskRun) => GateTaskRun) => {
    const { run } = snapshot;
    const task = apply(run.tasks[taskId] ?? { startedAt: services.clock.now().toISOString() });
    save({ ...run, tasks: { ...run.tasks, [taskId]: task } });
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

  // The microphone. It belongs here, not to a screen, so that no way of leaving can lose it.
  let active: ActiveRecording | undefined;
  let recordingFor = "";
  /** Raised to disown a microphone that has not come on yet. */
  let turn = 0;
  let saving: Promise<boolean> | undefined;

  /** Switches off and saves. false: the take could not be saved and is still held. */
  const stopTake = (): Promise<boolean> => {
    if (snapshot.take === "starting") {
      turn++;
      change({ take: "idle" });
    }
    if (saving) return saving;
    const recording = active;
    const taskId = recordingFor;
    if (!recording) return Promise.resolve(true);
    change({ take: "saving" });
    saving = recording.stop().then(
      ({ path }) => {
        active = saving = undefined;
        update(taskId, (r) => ({ ...r, recordings: [...(r.recordings ?? []), { path }] }));
        change({ take: "idle" });
        transcribe(taskId, path);
        return true;
      },
      () => {
        saving = undefined;
        change({ take: "failed" });
        return false;
      },
    );
    return saving;
  };

  const startTake = async (taskId: string) => {
    if (snapshot.take !== "idle" || snapshot.run.tasks[taskId]?.handedInAt) return;
    const mine = ++turn;
    change({ take: "starting" });
    try {
      const recording = await services.speech.record("gate");
      if (mine !== turn) return recording.cancel();
      active = recording;
      recordingFor = taskId;
      change({ take: "recording" });
      void recording.ended.then(() => {
        if (active === recording && snapshot.take === "recording") void stopTake();
      });
    } catch {
      if (mine !== turn) return;
      change({ take: "idle" });
      update(taskId, (r) => ({ ...r, technicalFailure: true }));
    }
  };

  const dropTake = () => {
    active?.cancel();
    active = undefined;
    change({ take: "idle" });
    update(recordingFor, (r) => ({ ...r, technicalFailure: true }));
  };

  const handingIn = new Set<string>();
  const handIn = async (task: GateTask) => {
    if (handingIn.has(task.id) || snapshot.run.tasks[task.id]?.handedInAt) return;
    handingIn.add(task.id);
    try {
      if (!(await stopTake())) return;
      const answer = snapshot.run.tasks[task.id]!;
      const at = services.clock.now().toISOString();
      const attempt = { at, sublevelId: snapshot.run.sublevelId, taskId: task.id, feedback: null };
      // A human rater reads the answers from here. Keyed answers have no attempt kind.
      if (task.skill === "writing" && answer.text?.trim()) {
        await services.attempts.save({ ...attempt, kind: "writing", response: answer.text });
      }
      for (const { path, text = "" } of answer.recordings ?? []) {
        await services.attempts.save({ ...attempt, kind: "speaking", response: text, audioPath: path });
      }
      change({ unsaved: false });
      update(task.id, (r) => ({ ...r, handedInAt: at }));
    } catch {
      change({ unsaved: true });
    } finally {
      handingIn.delete(task.id);
    }
  };

  return {
    get: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    update,
    patchRecording,
    transcribe,
    startTake,
    stopTake,
    dropTake,
    handIn,
    /** Whether a recording can be started at all, asked before a speaking task's clock runs. */
    checkMicrophone: () =>
      services.speech.record("gate").then(
        (recording) => (recording.cancel(), true),
        () => false,
      ),
    /** Only where the engine's `maySitAgain` allows it. */
    restart: () => save({ ...snapshot.run, tasks: {} }),
  };
}

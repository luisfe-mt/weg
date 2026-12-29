// Push-to-talk. The one rule that matters: the microphone never stays on without the learner
// seeing it, and it goes off when the screen is left or hidden.
import { useEffect, useRef, useState } from "react";
import type { ActiveRecording, Recording, RecordingKind, Speech } from "@/ports/speech";
import type { TEXT } from "./messages";

export type MicState = "idle" | "starting" | "recording" | "saving";
export type MicNotice = keyof typeof TEXT;

function noticeFor(error: unknown): MicNotice {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError") return "noMic";
  return "micFailed";
}

export function useMic(speech: Speech, onRecording: (recording: Recording) => void, kind: RecordingKind = "talk") {
  const [state, setState] = useState<MicState>("idle");
  const [notice, setNotice] = useState<MicNotice>();
  const active = useRef<ActiveRecording>(undefined);
  const phase = useRef<MicState>("idle");
  /** Released before the microphone was even on. */
  const stopWanted = useRef(false);
  /** Raised to disown whatever is under way. */
  const turn = useRef(0);
  const handOver = useRef(onRecording);
  handOver.current = onRecording;

  const move = (next: MicState) => {
    phase.current = next;
    setState(next);
  };

  async function stop() {
    if (phase.current === "starting") stopWanted.current = true;
    const recording = active.current;
    if (phase.current !== "recording" || !recording) return;
    const mine = turn.current;
    move("saving");
    try {
      const saved = await recording.stop();
      if (mine === turn.current) handOver.current(saved);
    } catch {
      if (mine === turn.current) setNotice("micFailed");
    }
    if (mine === turn.current) {
      active.current = undefined;
      move("idle");
    }
  }

  async function start() {
    if (phase.current !== "idle") return;
    const mine = ++turn.current;
    stopWanted.current = false;
    setNotice(undefined);
    move("starting");
    try {
      const recording = await speech.record(kind);
      if (mine !== turn.current) return recording.cancel();
      active.current = recording;
      move("recording");
      void recording.ended.then(() => {
        // Still "recording" means nobody here asked for the end.
        if (mine !== turn.current || phase.current !== "recording") return;
        setNotice("ended");
        void stop();
      });
      if (stopWanted.current) void stop();
    } catch (error) {
      if (mine !== turn.current) return;
      setNotice(noticeFor(error));
      move("idle");
    }
  }

  /** Microphone off, nothing kept. */
  function cancel() {
    turn.current++;
    active.current?.cancel();
    active.current = undefined;
    setNotice(undefined);
    move("idle");
  }

  /** The learner can no longer see the microphone: off, and say that nothing was kept. */
  function leave() {
    if (phase.current !== "starting" && phase.current !== "recording") return;
    cancel();
    setNotice("left");
  }

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") leave();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      turn.current++;
      active.current?.cancel();
    };
  }, []);

  /** Read from the ref, so that it is right before the next render. */
  const isOn = () => phase.current !== "idle";

  return { state, notice, start, stop, cancel, leave, isOn };
}

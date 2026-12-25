// One running task. The clock is worked out from the stored start, so nothing here can stop it.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { GateItem, GateTask } from "@/content/types";
import { secondsLeft } from "@/engine/gate";
import type { L1 } from "@/ports/ai-gateway";
import type { GateTaskRun } from "@/ports/session";
import type { ActiveRecording } from "@/ports/speech";
import type { Services } from "../session/types";
import { Explain } from "./text";

const DEFAULT_PLAYS = 2;

export interface TaskProps {
  task: GateTask;
  run: GateTaskRun;
  services: Services;
  l1?: L1;
  onChange(change: (run: GateTaskRun) => GateTaskRun): void;
  onRecorded(path: string): void;
  onHandIn(): void;
}

function useSecondsLeft(task: GateTask, run: GateTaskRun, services: Services): number {
  const read = () => secondsLeft(task, run.startedAt, services.clock);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return read();
}

export function Task({ task, run, services, l1, onChange, onRecorded, onHandIn }: TaskProps) {
  const left = useSecondsLeft(task, run, services);
  const recording = useRef<ActiveRecording>(undefined);
  const [isRecording, setRecording] = useState(false);
  const [failed, setFailed] = useState(false);
  const playing = useRef(new AbortController());
  const expired = useRef(false);

  const stopRecording = async () => {
    const active = recording.current;
    if (!active) return;
    recording.current = undefined;
    setRecording(false);
    try {
      onRecorded((await active.stop()).path);
    } catch {
      setFailed(true);
    }
  };

  const handIn = async () => {
    await stopRecording();
    onHandIn();
  };

  useEffect(() => {
    // Once: a hand-in that could not be saved is retried with the button.
    if (left > 0 || expired.current) return;
    expired.current = true;
    void handIn();
  });

  // Leaving the screen keeps what was recorded and stops what is playing.
  const leave = useRef(stopRecording);
  leave.current = stopRecording;
  useEffect(() => {
    const controller = new AbortController();
    playing.current = controller;
    return () => {
      controller.abort();
      void leave.current();
    };
  }, []);

  const record = async () => {
    setFailed(false);
    try {
      const active = await services.speech.record("gate");
      recording.current = active;
      setRecording(true);
      void active.ended.then(() => {
        if (recording.current === active) void leave.current();
      });
    } catch {
      setFailed(true);
    }
  };

  const play = async (text: string) => {
    // Counted before it plays, so that closing the app does not give the play back.
    onChange((r) => ({ ...r, plays: (r.plays ?? 0) + 1 }));
    try {
      const clip = await services.speech.synthesize(text);
      await services.speech.play(clip, { signal: playing.current.signal });
    } catch {
      onChange((r) => ({ ...r, plays: Math.max(0, (r.plays ?? 1) - 1) }));
      setFailed(true);
    }
  };

  const closed = left === 0;
  return (
    <section aria-label={task.format} className="space-y-4">
      <p role="timer" className="tabular-nums">
        {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left
      </p>
      <p lang="de" className="text-xl whitespace-pre-line">
        {task.instructions}
      </p>
      {task.instructionsGloss && l1 && <p lang={l1}>{task.instructionsGloss[l1]}</p>}

      {task.skill === "writing" && (
        <>
          <textarea
            aria-label="Your answer"
            lang="de"
            rows={10}
            autoFocus
            disabled={closed}
            className="w-full rounded-md border bg-background p-3 text-xl"
            value={run.text ?? ""}
            onChange={(e) => {
              const text = e.target.value;
              onChange((r) => ({ ...r, text }));
            }}
          />
          <p className="text-muted-foreground">
            {(run.text ?? "").split(/\s+/).filter(Boolean).length} words ({task.wordCount.min}
            {task.wordCount.max ? ` to ${task.wordCount.max}` : " or more"})
          </p>
        </>
      )}

      {task.skill === "speaking" && (
        <>
          <Explain id="speak" l1={l1} />
          {isRecording ? (
            <Button size="lg" onClick={() => void stopRecording()}>
              Stop recording
            </Button>
          ) : (
            <Button size="lg" disabled={closed} onClick={() => void record()}>
              Record
            </Button>
          )}
          {failed && (
            <div role="alert">
              <Explain id="noMicrophone" l1={l1} />
            </div>
          )}
        </>
      )}

      {(task.skill === "reading" || task.skill === "listening") && (
        <>
          {task.skill === "reading" ? (
            <p lang="de" className="text-xl whitespace-pre-line">
              {task.material.text}
            </p>
          ) : (
            <>
              <Button
                size="lg"
                disabled={closed || (run.plays ?? 0) >= (task.material.playsAllowed ?? DEFAULT_PLAYS)}
                onClick={() => void play(task.material.text)}
              >
                Play ({(task.material.playsAllowed ?? DEFAULT_PLAYS) - (run.plays ?? 0)} left)
              </Button>
              {failed && (
                <div role="alert">
                  <Explain id="noVoice" l1={l1} />
                </div>
              )}
            </>
          )}
          {task.items.map((item) => (
            <Question
              key={item.id}
              item={item}
              value={run.keyed?.[item.id] ?? ""}
              disabled={closed}
              onAnswer={(value) => onChange((r) => ({ ...r, keyed: { ...r.keyed, [item.id]: value } }))}
            />
          ))}
        </>
      )}

      <Button size="lg" variant="secondary" onClick={() => void handIn()}>
        Hand in
      </Button>
    </section>
  );
}

function Question({
  item,
  value,
  disabled,
  onAnswer,
}: {
  item: GateItem;
  value: string;
  disabled: boolean;
  onAnswer(value: string): void;
}) {
  const options = item.options ?? (item.type === "true-false" ? ["richtig", "falsch"] : undefined);
  return (
    <fieldset disabled={disabled} className="space-y-1" lang="de">
      <legend className="text-lg">{item.question}</legend>
      {options ? (
        options.map((option) => (
          <label key={option} className="flex gap-2">
            <input type="radio" name={item.id} checked={value === option} onChange={() => onAnswer(option)} />
            {option}
          </label>
        ))
      ) : (
        <input
          aria-label={item.question}
          className="w-full rounded-md border bg-background p-2"
          value={value}
          onChange={(e) => onAnswer(e.target.value)}
        />
      )}
    </fieldset>
  );
}

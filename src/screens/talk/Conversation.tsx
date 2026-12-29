// One role-play: speak, check the transcript, send, hear the answer. The partner never corrects;
// the hints wait beside each of the learner's turns.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { Sublevel, TalkScenario } from "@/content/types";
import { partnerTurn, type TalkTurn } from "@/engine/talk";
import { MAX_GAP_MS } from "@/engine/stopwatch";
import type { L1 } from "@/ports/ai-gateway";
import type { Recording, VoiceStatus } from "@/ports/speech";
import { failureOf, type Failure } from "../provider-problem";
import type { Services } from "../session/types";
import { failureText, TEXT } from "./messages";
import { TurnHints } from "./TurnHints";
import { useMic } from "./useMic";
import { record } from "../session/record";

interface ConversationProps {
  scenario: TalkScenario;
  sublevel: Sublevel;
  l1: L1;
  services: Services;
  onLeave(): void;
  /** The session is paused: microphone and sound off, no keys. */
  paused?: boolean;
  /** Inside the speaking block, which books the time itself. */
  inSession?: boolean;
  /** The learner has sent a turn. */
  onSpoke?(): void;
  /** A turn was saved as part of a conversation. */
  onTurn?(): void;
}

type Turn = TalkTurn & { recording?: Recording };

/** A take on its way to the partner: heard by the app, not yet confirmed. */
interface Take {
  recording: Recording;
  /** Absent while it is transcribed or when that failed. */
  text?: string;
  failure?: { why: Failure | undefined };
}

export function Conversation(props: ConversationProps) {
  const { scenario, sublevel, l1, services, onLeave, paused = false, inSession, onSpoke, onTurn } = props;
  const { speech, clock } = services;
  const [turns, setTurns] = useState<Turn[]>([{ speaker: "partner", text: scenario.partnerOpening }]);
  const [take, setTake] = useState<Take>();
  const [replying, setReplying] = useState(false);
  const [replyFailure, setReplyFailure] = useState<{ why: Failure | undefined }>();
  const [voice, setVoice] = useState<VoiceStatus>();
  const [playFailed, setPlayFailed] = useState(false);
  const [timeNotSaved, setTimeNotSaved] = useState(false);
  const [turnNotSaved, setTurnNotSaved] = useState(false);
  /** The learner's turn the partner is answering. */
  const unanswered = useRef<Turn>(undefined);
  /** For what arrives later, such as a reply during a pause. */
  const isPaused = useRef(paused);
  isPaused.current = paused;
  const [finished, setFinished] = useState(false);
  const abort = useRef(new AbortController());
  const sound = useRef<AbortController>(undefined);
  /** Whether Space is what keeps the microphone on. */
  const held = useRef(false);
  /** Speaking time is counted up to here. */
  const booked = useRef(clock.now().getTime());

  async function play(source: Recording | string) {
    // What the speakers say, the microphone records as the learner's turn.
    if (mic.isOn() || isPaused.current) return;
    sound.current?.abort();
    const { signal } = (sound.current = new AbortController());
    setPlayFailed(false);
    try {
      const clip = typeof source === "string" ? await speech.synthesize(source) : source;
      if (!signal.aborted) await speech.play(clip, { signal });
    } catch {
      if (!signal.aborted) setPlayFailed(true);
    }
  }

  async function transcribe(recording: Recording) {
    const { signal } = abort.current;
    setTake({ recording });
    try {
      const { text } = await services.ai.transcribe(recording, { language: "de" });
      if (!signal.aborted) setTake({ recording, text: text.trim().normalize("NFC") });
    } catch (error) {
      if (!signal.aborted) setTake({ recording, failure: { why: failureOf(error) } });
    }
  }

  const mic = useMic(speech, (recording) => void transcribe(recording));

  function startMic() {
    sound.current?.abort();
    void mic.start();
  }
  const busy = replying || (take !== undefined && take.text === undefined && !take.failure);
  /** A new take is possible: nothing under way and the partner has had the last word. */
  const myTurn = !finished && !busy && !take && turns[turns.length - 1]?.speaker === "partner";

  /** The time since the last turn, without long pauses: an open screen is not practice. */
  function bookTime() {
    if (inSession) return;
    const now = clock.now().getTime();
    const from = Math.max(booked.current, now - MAX_GAP_MS);
    booked.current = now;
    const seconds = Math.round((now - from) / 1000);
    if (seconds <= 0) return;
    const entry = { startedAt: new Date(from).toISOString(), seconds, sublevelId: scenario.sublevel, skill: "speaking" as const };
    record(services, () => services.ledger.append(entry)).catch(() => setTimeNotSaved(true));
  }

  /**
   * Saved once the partner has answered, so that a partner that fails uses up no conversation day
   * (src/engine/speaking.ts), or when the learner does not wait for the answer.
   */
  function saveTurn({ text, recording }: Turn) {
    onTurn?.();
    const attempt = {
      at: clock.now().toISOString(),
      sublevelId: scenario.sublevel,
      kind: "speaking" as const,
      taskId: scenario.id,
      response: text,
      audioPath: recording?.path,
      feedback: null,
    };
    record(services, async () => void (await services.attempts.save(attempt))).catch(() => setTurnNotSaved(true));
  }

  function saveUnanswered() {
    if (unanswered.current) saveTurn(unanswered.current);
    unanswered.current = undefined;
  }

  async function reply(history: Turn[]) {
    const { signal } = abort.current;
    setReplying(true);
    setReplyFailure(undefined);
    unanswered.current = history[history.length - 1];
    try {
      const { say } = await partnerTurn(
        scenario,
        history.map(({ speaker, text }) => ({ speaker, text })),
        { gateway: services.ai, lemmas: services.lemmas, sublevels: listSublevels(), signal },
      );
      if (signal.aborted) return;
      setTurns([...history, { speaker: "partner", text: say }]);
      saveUnanswered();
      void play(say);
    } catch (error) {
      if (signal.aborted) return;
      unanswered.current = undefined;
      setReplyFailure({ why: failureOf(error) });
    }
    setReplying(false);
  }

  function send() {
    if (!take?.text) return;
    const history: Turn[] = [...turns, { speaker: "learner", text: take.text, recording: take.recording }];
    setTurns(history);
    setTake(undefined);
    bookTime();
    onSpoke?.();
    void reply(history);
  }

  function redo() {
    setTake(undefined);
    startMic();
  }

  function finish() {
    saveUnanswered();
    mic.cancel();
    abort.current.abort();
    abort.current = new AbortController();
    setTake(undefined);
    setReplying(false);
    setReplyFailure(undefined);
    setFinished(true);
  }

  useEffect(() => {
    const controller = (abort.current = new AbortController());
    speech.status().then(
      (status) => {
        setVoice(status);
        if (status.state === "ready" && !controller.signal.aborted) void play(scenario.partnerOpening);
      },
      () => setVoice({ state: "unavailable" }),
    );
    return () => {
      saveUnanswered();
      abort.current.abort();
      sound.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!paused) return;
    held.current = false;
    sound.current?.abort();
    mic.leave();
  }, [paused]);

  // Hold Space to talk. No dependency list: the handlers must see the latest render.
  useEffect(() => {
    const onControl = (target: EventTarget | null) =>
      target instanceof Element && target.closest("button, a, input, textarea, select, summary");
    function down(event: KeyboardEvent) {
      if (event.key !== " " || event.ctrlKey || event.altKey || event.metaKey) return;
      // On a button or in a field, Space keeps its own meaning.
      if (onControl(event.target) || !myTurn || paused) return;
      event.preventDefault();
      if (event.repeat) return;
      held.current = true;
      startMic();
    }
    function up(event: KeyboardEvent) {
      if (event.key === " " && held.current) blur();
    }
    // Also for blur: a key let go outside the window is never reported.
    function blur() {
      if (!held.current) return;
      held.current = false;
      void mic.stop();
    }
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  });

  const recording = mic.state === "starting" || mic.state === "recording";
  const last = turns[turns.length - 1];
  const scenarioWords = new Set(
    [scenario.partnerRole, scenario.learnerRole, scenario.partnerOpening, ...(scenario.partnerFacts ?? [])].flatMap(
      (german) => german.match(/\p{L}+/gu) ?? [],
    ),
  );
  return (
    <section aria-label="Conversation" className="flex flex-col items-start gap-6">
      <ol aria-label="Turns" className="flex w-full flex-col gap-4">
        {turns.map((turn, i) => (
          <li key={i} className="flex flex-col items-start gap-2">
            <p className="text-muted-foreground">{turn.speaker === "partner" ? "Partner" : "You"}</p>
            <p lang="de" className="text-2xl">
              {turn.text}
            </p>
            {turn.recording && (
              <TurnHints
                text={turn.text}
                recording={turn.recording}
                sublevel={sublevel}
                l1={l1}
                services={services}
                scenarioWords={scenarioWords}
                micOn={mic.state !== "idle"}
                onPlay={(source) => void play(source)}
              />
            )}
          </li>
        ))}
      </ol>
      {/* For a screen reader: each reply, with or without a voice. Empty at first, or the opening
          line would not count as news. */}
      <div role="log" aria-label="Latest reply" className="sr-only">
        {voice && last?.speaker === "partner" && (
          <p key={turns.length} lang="de">
            {last.text}
          </p>
        )}
      </div>
      <div role="status" lang={l1} className="flex flex-col gap-2">
        {voice && voice.state !== "ready" && <p>{TEXT.noVoice[l1]}</p>}
        {voice?.state === "no-voice" && <p>{voice.help[l1]}</p>}
        {playFailed && <p>{TEXT.playFailed[l1]}</p>}
        {recording && <p>{TEXT.recording[l1]}</p>}
        {mic.notice && <p>{TEXT[mic.notice][l1]}</p>}
        {take && take.text === undefined && !take.failure && <p>{TEXT.transcribing[l1]}</p>}
        {take?.failure && <p>{failureText(take.failure.why)[l1]}</p>}
        {take?.text === "" && <p>{TEXT.empty[l1]}</p>}
        {replying && <p>{TEXT.replying[l1]}</p>}
        {replyFailure && <p>{failureText(replyFailure.why)[l1]}</p>}
        {timeNotSaved && <p>{TEXT.timeNotSaved[l1]}</p>}
        {turnNotSaved && <p>{TEXT.turnNotSaved[l1]}</p>}
        {finished && <p>{TEXT.done[l1]}</p>}
      </div>

      {take?.text && (
        <div className="flex flex-col items-start gap-3">
          <p lang={l1}>{TEXT.check[l1]}</p>
          <h3 className="font-semibold">What the app heard</h3>
          <p id="heard" lang="de" className="text-3xl">
            {take.text}
          </p>
          <div className="flex gap-2">
            <Button size="lg" className="focus-visible:ring-ring" aria-describedby="heard" autoFocus onClick={send}>
              Send
            </Button>
            <Button size="lg" variant="outline" className="focus-visible:ring-ring" onClick={redo}>
              Redo
            </Button>
          </div>
        </div>
      )}
      {take && (take.failure || take.text === "") && (
        <div className="flex gap-2">
          {take.failure && (
            <Button className="focus-visible:ring-ring" onClick={() => void transcribe(take.recording)}>
              Try again
            </Button>
          )}
          <Button variant="outline" className="focus-visible:ring-ring" onClick={redo}>
            Redo
          </Button>
        </div>
      )}
      {replyFailure && (
        <Button className="focus-visible:ring-ring" onClick={() => void reply(turns)}>
          Ask for the reply again
        </Button>
      )}
      {myTurn && (
        <div className="flex flex-col items-start gap-2">
          <p lang={l1}>{TEXT.how[l1]}</p>
          <Button
            size="lg"
            className="focus-visible:ring-ring"
            aria-pressed={recording}
            // A held Enter must not switch the microphone on and off again.
            onKeyDown={(event) => event.repeat && event.preventDefault()}
            onClick={() => (recording ? void mic.stop() : startMic())}
          >
            {recording ? "Stop" : "Start speaking"}
          </Button>
        </div>
      )}
      <div className="flex gap-2">
        {!finished && (
          <Button variant="outline" className="focus-visible:ring-ring" onClick={finish}>
            {inSession ? "End role-play" : "Finish conversation"}
          </Button>
        )}
        <Button variant="ghost" className="focus-visible:ring-ring" onClick={onLeave}>
          Other situations
        </Button>
      </div>
    </section>
  );
}

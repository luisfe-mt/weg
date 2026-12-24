import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import { addCard } from "./read/addCard";
import { loadReading, type Reading, type ReadingRequest } from "./read/load";
import { AI_FAILURES, TEXT, TOO_HARD } from "./read/messages";
import { Retell } from "./read/Retell";
import { TextView } from "./read/TextView";
import { WordCard, type CardStatus } from "./read/WordCard";
import { baseWords, countWords, findItems, splitText, type Word } from "./read/words";
import type { ReadBlockProps } from "./types";

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/**
 * North star §6, module 3: today's text, tap-to-card and a typed retell. Audio is offered only
 * when a voice is ready. Needs `services` clock, settings, cards, reviews, texts, attempts,
 * known, lemmas, ai and speech.
 */
export function ReadBlock(props: ReadBlockProps) {
  const { l1, services, sublevel, paused, onDone } = props;
  // Fixed for the life of the block, so that a new render never asks for the text again.
  const [request] = useState<ReadingRequest & Pick<ReadBlockProps, "onShadowLines">>(() => ({
    services,
    sublevel,
    plan: props.plan,
    grammar: props.grammar,
    onShadowLines: props.onShadowLines,
  }));
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading>();
  const [loadError, setLoadError] = useState<string>();

  const [openWord, setOpenWord] = useState<Word>();
  const [statuses, setStatuses] = useState<Record<string, CardStatus>>({});
  const [newCards, setNewCards] = useState(0);
  const saving = useRef(false);

  const [step, setStep] = useState<"read" | "retell" | "saved">("read");
  const [summary, setSummary] = useState("");
  const [savingSummary, setSavingSummary] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  const [canPlay, setCanPlay] = useState(false);
  const [playing, setPlaying] = useState<AbortController>();
  const [playFailed, setPlayFailed] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    loadReading(request, abort.signal).then(
      (loaded) => {
        if (abort.signal.aborted) return;
        setReading(loaded);
        if (loaded.result.kind === "text") request.onShadowLines(loaded.result.shadowLines);
      },
      (e: unknown) => {
        if (!abort.signal.aborted) setLoadError(String(e));
      },
    );
    return () => abort.abort();
  }, [request, attempt]);

  useEffect(() => {
    let left = false;
    // Without a voice the block says nothing about listening.
    request.services.speech.status().then(
      (status) => !left && setCanPlay(status.state === "ready"),
      () => {},
    );
    return () => {
      left = true;
    };
  }, [request]);

  useEffect(() => () => playing?.abort(), [playing]);
  useEffect(() => {
    if (paused) playing?.abort();
  }, [paused, playing]);

  // What was focused may have gone with the last state: take the focus back to the title.
  useEffect(() => {
    if (!paused && document.activeElement === document.body) heading.current?.focus();
  }, [reading, loadError, step, paused]);

  const text = reading?.result.kind === "text" ? reading.result : undefined;
  const lines = useMemo(() => (text ? splitText(text.text) : []), [text]);
  const unknown = useMemo(() => new Set(text?.unknown.map((u) => u.lemma)), [text]);
  const isNew = (word: Word) =>
    !!reading && [word.text, ...baseWords(word, reading.tables)].some((lemma) => unknown.has(lemma));

  function retry() {
    setReading(undefined);
    setLoadError(undefined);
    setOpenWord(undefined);
    setAttempt((n) => n + 1);
  }

  const focusWord = () => root.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();

  function closeWord() {
    focusWord();
    setOpenWord(undefined);
  }

  async function add(item: VocabularyItem) {
    // One at a time, so that two quick clicks cannot both pass the daily limit.
    if (saving.current) return;
    saving.current = true;
    setStatuses((all) => ({ ...all, [item.id]: "saving" }));
    let status: CardStatus;
    try {
      status = await addCard(item, sublevel, services);
    } catch {
      status = "addFailed";
    }
    saving.current = false;
    if (status === "added") setNewCards((n) => n + 1);
    // The button goes away with this status, and the focus must not go with it.
    if (status !== "addFailed") focusWord();
    setStatuses((all) => ({ ...all, [item.id]: status }));
  }

  async function saveSummary() {
    if (!text || savingSummary) return;
    setSavingSummary(true);
    setSaveError(undefined);
    try {
      await services.attempts.save({
        at: services.clock.now().toISOString(),
        sublevelId: sublevel.id,
        kind: "retell",
        taskId: text.textId,
        response: summary.normalize("NFC").trim(),
        feedback: null,
      });
      setStep("saved");
    } catch (e) {
      setSaveError(String(e));
    }
    setSavingSummary(false);
  }

  function listen() {
    if (!text) return;
    const abort = new AbortController();
    setPlaying(abort);
    setPlayFailed(false);
    const { speech } = services;
    speech
      .synthesize(text.text)
      .then((clip) => speech.play(clip, { signal: abort.signal }))
      .catch(() => setPlayFailed(true))
      .finally(() => setPlaying((now) => (now === abort ? undefined : now)));
  }

  function finish() {
    if (!text) return onDone(reading || loadError ? "No text today" : "Reading skipped");
    const words = countWords(text.text);
    onDone(`${words} ${words === 1 ? "word" : "words"}, ${newCards} new ${newCards === 1 ? "card" : "cards"}`);
  }

  const button = (label: string, onClick: () => void, variant: "default" | "outline" = "default") => (
    <Button
      size="lg"
      variant={variant}
      className="focus-visible:ring-ring"
      onKeyDown={ignoreRepeat}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  const title = (content: string, lang: "de" | "en") => (
    <h2
      ref={heading}
      tabIndex={-1}
      lang={lang}
      className="rounded-sm text-3xl font-semibold focus-visible:outline-2 focus-visible:outline-ring"
    >
      {content}
    </h2>
  );

  if (!text) {
    const failed = loadError !== undefined;
    return (
      <div className="flex flex-col items-start gap-4">
        {title("Today's text", "en")}
        {failed ? (
          <div role="alert">
            <p lang={l1}>{TEXT.broken[l1]}</p>
            <p className="text-sm text-muted-foreground">{loadError}</p>
          </div>
        ) : (
          <div role="status" lang={l1} className="text-lg">
            {reading ? (
              <>
                <p>{(reading.failure ? AI_FAILURES[reading.failure] : TOO_HARD)[l1]}</p>
                <p>{TEXT.none[l1]}</p>
              </>
            ) : (
              <p>{TEXT.loading[l1]}</p>
            )}
          </div>
        )}
        <div className="flex gap-3">
          {(reading || failed) && button("Try again", retry)}
          {button(reading || failed ? "Finish block" : "Skip reading", finish, "outline")}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={root}
      className="flex flex-col items-start gap-6"
      onKeyDown={(event) => {
        // Handled here, so that the session does not also pause.
        if (event.key !== "Escape" || !openWord || step === "retell") return;
        event.preventDefault();
        closeWord();
      }}
    >
      {title(step === "retell" ? "Your summary" : text.title, step === "retell" ? "en" : "de")}
      {step !== "retell" && (
        <>
          {reading?.olderDay && (
            <div className="flex flex-col items-start gap-2">
              <p role="status" lang={l1}>
                {TEXT.older[l1]} {reading.olderDay}.{" "}
                {(reading.failure ? AI_FAILURES[reading.failure] : TOO_HARD)[l1]}
              </p>
              {step === "read" && button("Try for a new text", retry, "outline")}
            </div>
          )}
          <p lang={l1} className="text-muted-foreground">
            {TEXT.howToRead[l1]}
          </p>
          {canPlay && button(playing ? "Stop" : "Listen", playing ? () => playing.abort() : listen, "outline")}
          {playFailed && (
            <p role="alert" lang={l1}>
              {TEXT.playFailed[l1]}
            </p>
          )}
          <TextView key={text.textId} lines={lines} open={openWord?.index} isNew={isNew} onOpen={setOpenWord} />
          {openWord && reading && (
            <WordCard
              written={openWord.text}
              bases={baseWords(openWord, reading.tables)}
              items={findItems(openWord, reading.tables, sublevel)}
              isNew={isNew(openWord)}
              statuses={statuses}
              l1={l1}
              onAdd={add}
              onClose={closeWord}
            />
          )}
        </>
      )}
      {step === "retell" && (
        <Retell value={summary} l1={l1} saving={savingSummary} onChange={setSummary} onSave={saveSummary} />
      )}
      {saveError && step === "retell" && (
        <div role="alert">
          <p lang={l1}>{TEXT.saveFailed[l1]}</p>
          <p className="text-sm text-muted-foreground">{saveError}</p>
        </div>
      )}
      {step === "saved" ? (
        <>
          <p role="status" lang={l1} className="text-lg">
            {TEXT.saved[l1]}
          </p>
          <p lang="de" className="text-xl whitespace-pre-wrap">
            {summary}
          </p>
          <Button size="lg" className="focus-visible:ring-ring" autoFocus onKeyDown={ignoreRepeat} onClick={finish}>
            Finish block
          </Button>
        </>
      ) : (
        <div className="flex flex-wrap gap-3">
          {step === "read"
            ? button("Retell the text", () => setStep("retell"))
            : button("Back to the text", () => setStep("read"), "outline")}
          {button("Finish without summary", finish, "outline")}
        </div>
      )}
    </div>
  );
}

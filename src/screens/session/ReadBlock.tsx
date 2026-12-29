import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import type { VocabularyItem } from "@/content/types";
import type { VoiceStatus } from "@/ports/speech";
import { addCard } from "./read/addCard";
import { draftsOf, sending } from "./read/drafts";
import { notSaved, once, record } from "./record";
import { loadReading, type Reading, type ReadingRequest } from "./read/load";
import { NO_NEW_TEXT, TEXT } from "./read/messages";
import { speechParts } from "./read/speechParts";
import { Retell } from "./read/Retell";
import { TextView } from "./read/TextView";
import { WordCard, type CardStatus } from "./read/WordCard";
import { baseWords, countWords, findItems, splitLemmas, splitText, type Word } from "./read/words";
import type { ReadBlockProps } from "./types";

/** A held Enter key must not press the button that has just appeared under it. */
function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

/**
 * North star §6, module 3: today's text, tap-to-card and a typed retell. Audio is offered only
 * when a voice is ready. Needs `services` clock, settings, cards, reviews, texts, attempts,
 * known, lemmas, pronunciations, ai and speech.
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
  /** Items whose card is being saved. */
  const adding = useRef(new Set<string>());

  const [step, setStep] = useState<"read" | "retell" | "saved">("read");
  const [summary, setSummary] = useState("");
  /** The field as it is now, for a save that comes back after more was typed. */
  const typed = useRef("");
  const [savingSummary, setSavingSummary] = useState(false);
  const [savedPart, setSavedPart] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [saveUnsure, setSaveUnsure] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const [voice, setVoice] = useState<VoiceStatus>();
  const [playing, setPlaying] = useState<AbortController>();
  const [playFailed, setPlayFailed] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    const drafts = draftsOf(request.services);
    const options = { fresh: attempt > 0, hasDraft: (textId: string) => !!drafts.get(textId)?.trim() };
    loadReading(request, options, abort.signal).then(
      (loaded) => {
        if (abort.signal.aborted) return;
        setReading(loaded);
        if (loaded.result.kind !== "text") return;
        typed.current = drafts.get(loaded.result.textId) ?? "";
        setSummary(typed.current);
        request.onShadowLines(loaded.result.shadowLines);
      },
      (e: unknown) => {
        if (!abort.signal.aborted) setLoadError(String(e));
      },
    );
    return () => abort.abort();
  }, [request, attempt]);

  useEffect(() => {
    let left = false;
    // Listening is offered with a voice, and a missing German voice is explained. Else: silence.
    request.services.speech.status().then(
      (status) => !left && setVoice(status),
      () => {},
    );
    return () => {
      left = true;
    };
  }, [request]);

  // Audio ends with the block, with a pause and when the learner starts to retell.
  useEffect(() => () => playing?.abort(), [playing]);
  useEffect(() => {
    if (paused || step === "retell") playing?.abort();
  }, [paused, step, playing]);

  // What was focused may have gone with the last state: take the focus back to the title.
  useEffect(() => {
    // In the retell that is the field, as after "Keep my summary".
    if (!paused && document.activeElement === document.body) {
      (root.current?.querySelector("textarea") ?? heading.current)?.focus();
    }
  }, [reading, loadError, step, paused, leaving]);

  const text = reading?.result.kind === "text" ? reading.result : undefined;
  const lines = useMemo(() => (text ? splitText(text.text) : []), [text]);
  const unknown = useMemo(() => new Set(text?.unknown.map((u) => u.lemma)), [text]);
  /** The base words of the word as it stands: the joined verb, for the verb of a split verb. */
  const basesOf = (word: Word, { tables, vocabulary }: Reading) => {
    const split = splitLemmas(word, tables, vocabulary);
    return split.length ? split : baseWords(word, tables);
  };
  const isNew = (word: Word) =>
    !!reading && [word.text, ...basesOf(word, reading)].some((lemma) => unknown.has(lemma));

  function retry() {
    setReading(undefined);
    setLoadError(undefined);
    setOpenWord(undefined);
    setSaveError(undefined);
    setSavedPart(false);
    setAttempt((n) => n + 1);
  }

  const focusWord = () => root.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();

  function closeWord() {
    focusWord();
    setOpenWord(undefined);
  }

  async function add(item: VocabularyItem) {
    if (adding.current.has(item.id)) return;
    adding.current.add(item.id);
    setStatuses((all) => ({ ...all, [item.id]: "saving" }));
    let status = "addFailed" as CardStatus;
    try {
      await record(services, async () => void (status = await addCard(item, services)));
    } catch {
      status = "addFailed";
    }
    adding.current.delete(item.id);
    if (status === "added") setNewCards((n) => n + 1);
    // The button goes away with this status, and the focus must not go with it.
    const focused = (document.activeElement as HTMLElement | null)?.dataset.item;
    if (status !== "addFailed" && focused === item.id) focusWord();
    setStatuses((all) => ({ ...all, [item.id]: status }));
  }

  function type(value: string) {
    typed.current = value;
    setSummary(value);
    if (text) draftsOf(services).set(text.textId, value);
  }

  async function saveSummary() {
    if (!text || savingSummary) return;
    setSavingSummary(true);
    setSaveError(undefined);
    setSavedPart(false);
    const sent = summary;
    try {
      const of = `${text.textId} ${sent}`;
      let held = sending.get(services);
      if (held?.of !== of) {
        const attempt = {
          at: services.clock.now().toISOString(),
          sublevelId: sublevel.id,
          kind: "retell" as const,
          taskId: text.textId,
          response: sent.normalize("NFC").trim(),
          feedback: null,
        };
        // `once`: pressing again after the time limit waits for this save and makes no second one.
        held = { of, write: once(async () => void (await services.attempts.save(attempt))) };
        sending.set(services, held);
      }
      await record(services, held.write);
      sending.delete(services);
      // Not the draft of a block opened since, if more was typed there.
      const drafts = draftsOf(services);
      if (drafts.get(text.textId) === sent) drafts.delete(text.textId);
      if (typed.current === sent) {
        setLeaving(false);
        setStep("saved");
      } else setSavedPart(true);
    } catch (e) {
      setSaveError(String(e));
      setSaveUnsure(notSaved(e, false, true));
    }
    setSavingSummary(false);
  }

  function listen() {
    if (!text) return;
    const abort = new AbortController();
    setPlaying(abort);
    setPlayFailed(false);
    const done = () => setPlaying((now) => (now === abort ? undefined : now));
    // At once, also while the sound is still being made.
    abort.signal.addEventListener("abort", done);
    const { speech } = services;
    // Asked for every time: a voice keeps only its latest sounds.
    const playAll = async () => {
      for (const part of speechParts(text.text)) {
        const clip = await speech.synthesize(part);
        if (abort.signal.aborted) return;
        await speech.play(clip, { signal: abort.signal });
        if (abort.signal.aborted) return;
      }
    };
    playAll()
      .catch(() => !abort.signal.aborted && setPlayFailed(true))
      .finally(done);
  }

  /** A summary that was typed and not saved is not thrown away without asking. */
  function askToFinish() {
    if (summary.trim()) setLeaving(true);
    else finish();
  }

  function finish() {
    playing?.abort();
    if (text) draftsOf(services).delete(text.textId);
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
                {reading.why && <p>{NO_NEW_TEXT[reading.why][l1]}</p>}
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
                {TEXT.older[l1]} {reading.olderDay}. {reading.why && NO_NEW_TEXT[reading.why][l1]}
              </p>
              {/* A summary belongs to one text, so the text stays once one is begun. */}
              {step === "read" && !summary.trim() && button("Try for a new text", retry, "outline")}
            </div>
          )}
          <p lang={l1} className="text-muted-foreground">
            {TEXT.howToRead[l1]}
          </p>
          {voice?.state === "ready" &&
            button(playing ? "Stop" : "Listen", playing ? () => playing.abort() : listen, "outline")}
          {voice?.state === "no-voice" && (
            <p lang={l1} className="text-muted-foreground">
              {voice.help[l1]}
            </p>
          )}
          {playFailed && (
            <p role="alert" lang={l1}>
              {TEXT.playFailed[l1]}
            </p>
          )}
          <TextView key={text.textId} lines={lines} l1={l1} open={openWord?.index} isNew={isNew} onOpen={setOpenWord} />
          <WordCard
            word={
              openWord &&
              reading && {
                written: openWord.text,
                bases: basesOf(openWord, reading),
                items: findItems(openWord, reading.tables, reading.vocabulary),
                isNew: isNew(openWord),
              }
            }
            statuses={statuses}
            l1={l1}
            pronunciations={services.pronunciations}
            onAdd={add}
            onClose={closeWord}
          />
        </>
      )}
      {step === "retell" && (
        <Retell value={summary} l1={l1} saving={savingSummary} onChange={type} onSave={saveSummary} />
      )}
      {savedPart && step === "retell" && (
        <p role="status" lang={l1}>
          {TEXT.savedPart[l1]}
        </p>
      )}
      {saveError && step === "retell" && (
        <div role="alert">
          <p lang={l1}>{(saveUnsure ? TEXT.saveUnsure : TEXT.saveFailed)[l1]}</p>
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
      ) : leaving ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" lang={l1}>
            {TEXT.unsaved[l1]}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              size="lg"
              className="focus-visible:ring-ring"
              autoFocus
              onKeyDown={ignoreRepeat}
              onClick={() => {
                setLeaving(false);
                setStep("retell");
              }}
            >
              Keep my summary
            </Button>
            {button("Discard and finish", finish, "outline")}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          {step === "read"
            ? button("Retell the text", () => setStep("retell"))
            : button("Back to the text", () => setStep("read"), "outline")}
          {button("Finish without summary", askToFinish, "outline")}
        </div>
      )}
    </div>
  );
}

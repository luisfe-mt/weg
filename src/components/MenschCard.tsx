import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import { partnerCard } from "@/content/partner-card";
import { conversationEntry, weeklySlot } from "@/engine/mensch";
import type { L1 } from "@/ports/ai-gateway";
import type { Clock } from "@/ports/clock";
import type { LedgerEntry, LedgerStore, NewLedgerEntry } from "@/ports/ledger-store";
import { notSaved } from "@/screens/session/record";

const TEXT = {
  about: {
    en: "Once a week, talk in German for 30 minutes with a person, for example a tandem partner or a tutor. Weg cannot find that person for you. If a week does not work out, nothing happens.",
    es: "Una vez a la semana, habla en alemán 30 minutos con una persona, por ejemplo en un tándem o con un profesor particular. Weg no puede buscarte a esa persona. Si una semana no puede ser, no pasa nada.",
  },
  handOver: {
    en: "Show your partner the German part below. It tells them their role, what to do and what they know.",
    es: "Enseña a la otra persona la parte en alemán de abajo. Ahí pone su papel, qué tiene que hacer y qué sabe.",
  },
  notRecorded: {
    en: "Weg does not record or listen to the conversation.",
    es: "Weg no graba ni escucha la conversación.",
  },
  adds: {
    en: "“Done” adds 30 minutes to your hours. It cannot be undone.",
    es: "«Done» suma 30 minutos a tus horas. No se puede deshacer.",
  },
  done: {
    en: "This week's conversation is done.",
    es: "La conversación de esta semana está hecha.",
  },
  failed: {
    en: "This could not be saved. Try again.",
    es: "No se ha podido guardar. Inténtalo otra vez.",
  },
  unsure: {
    en: "Weg does not know yet whether this was saved. Wait a moment, then press the button again: it is counted only once.",
    es: "Weg todavía no sabe si se ha guardado. Espera un momento y vuelve a pulsar el botón: solo se cuenta una vez.",
  },
} satisfies Record<string, Record<L1, string>>;

/**
 * The entry handed to each ledger, kept for a second press. The ledger takes one booking for a start
 * time, so an entry that arrives after the time limit is not counted twice.
 */
const handedIn = new WeakMap<LedgerStore, NewLedgerEntry>();

interface MenschCardProps {
  sublevelId: string;
  /** The whole ledger. */
  entries: readonly LedgerEntry[];
  clock: Clock;
  ledger: LedgerStore;
  /** Runs a save under the time limit of every other one. */
  save(write: () => Promise<void>): Promise<void>;
  /** Both languages until the learner has chosen one. */
  l1?: L1;
  /** The conversation was added to the ledger. */
  onSaved(): void;
}

/** The weekly task card for the learner and the person they talk to. Closed until asked for. */
export function MenschCard({ sublevelId, entries, clock, ledger, save, l1, onSaved }: MenschCardProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<"failed" | "unsure">();
  const summary = useRef<HTMLElement>(null);

  const sublevel = listSublevels().find((s) => s.id === sublevelId);
  const slot = sublevel && weeklySlot(sublevel, entries, clock);
  if (!slot) return null;
  const { scenario, done } = slot;

  const langs: readonly L1[] = l1 ? [l1] : ["en", "es"];
  const explain = (id: keyof typeof TEXT) =>
    langs.map((lang) => (
      <p key={lang} lang={lang}>
        {TEXT[id][lang]}
      </p>
    ));

  const markDone = async () => {
    setSaving(true);
    setFailed(undefined);
    try {
      await save(async () => {
        // Read again, so that a week is never counted twice.
        let entry = conversationEntry(sublevelId, await ledger.list(), clock);
        if (!entry) return;
        const before = handedIn.get(ledger);
        // Only an entry of this week is handed in again.
        const day = before && clock.localDay(new Date(before.startedAt)).key;
        if (before && day && !conversationEntry(sublevelId, [{ ...before, day }], clock)) entry = before;
        handedIn.set(ledger, entry);
        await ledger.append(entry);
      });
      onSaved();
      // The button is about to go, and the keyboard must not be left nowhere.
      summary.current?.focus();
    } catch (e) {
      setFailed(notSaved(e, "failed", "unsure"));
    }
    setSaving(false);
  };

  return (
    <details className="rounded-lg border p-4" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary ref={summary} className="cursor-pointer text-lg font-semibold">
        <h2 className="inline">{done ? "Weekly conversation: done" : "Weekly conversation"}</h2>
      </summary>
      {open && (
        <div className="mt-3 flex flex-col items-start gap-4">
          {/* There before its text, so that a screen reader announces it. */}
          <div role="status">{done && explain("done")}</div>
          <div>{explain("about")}</div>
          {langs.map((lang) => (
            <section key={lang} lang={lang} className="flex flex-col gap-2">
              <h3 className="font-semibold">{scenario.title[lang]}</h3>
              <p>{scenario.situation[lang]}</p>
              <ul className="list-disc pl-5">
                {scenario.goals.map((goal) => (
                  <li key={goal.en}>{goal[lang]}</li>
                ))}
              </ul>
            </section>
          ))}
          <div>
            {explain("handOver")}
            {explain("notRecorded")}
          </div>
          {/* German only, and only texts from curriculum/: this part is read by the partner. */}
          <section lang="de" aria-labelledby="mensch-partner" className="flex flex-col gap-2 border-l-4 pl-4 text-lg">
            <h3 id="mensch-partner" className="font-semibold">
              {partnerCard.title}
            </h3>
            <p>{partnerCard.instruction}</p>
            <h4 className="font-semibold">{partnerCard.yourRole}</h4>
            <p>{scenario.partnerRole}</p>
            <h4 className="font-semibold">{partnerCard.otherRole}</h4>
            <p>{scenario.learnerRole}</p>
            <p>{partnerCard.register[scenario.register]}</p>
            {scenario.situationDe && (
              <>
                <h4 className="font-semibold">{partnerCard.otherTask}</h4>
                <p>{scenario.situationDe}</p>
              </>
            )}
            <h4 className="font-semibold">{partnerCard.opening}</h4>
            <p>„{scenario.partnerOpening}“</p>
            <h4 className="font-semibold">{partnerCard.facts}</h4>
            <ul className="list-disc pl-5">
              {scenario.partnerFacts?.map((fact) => (
                <li key={fact}>{fact}</li>
              ))}
            </ul>
          </section>
          {/* #63: recording needs a consent both people give, in words LuisFe decides. It goes here,
              before the conversation is marked done. */}
          {!done && (
            <div className="flex flex-col items-start gap-2">
              <div className="text-muted-foreground">{explain("adds")}</div>
              <Button variant="outline" className="focus-visible:ring-ring" disabled={saving} onClick={() => void markDone()}>
                Done: we talked for 30 minutes
              </Button>
              {failed && <div role="alert">{explain(failed)}</div>}
            </div>
          )}
        </div>
      )}
    </details>
  );
}

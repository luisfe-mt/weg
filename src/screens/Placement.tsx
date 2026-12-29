import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import type { SublevelId } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";
import type { Services } from "./session/types";

type Status = { state: "idle" } | { state: "saved" } | { state: "error"; message: string };

/** Once there is time or a gate run, another sublevel could jump over a gate. */
const LOCKED: Record<L1, string> = {
  en: "You have started, so this is locked: changing the sublevel could jump over a gate test.",
  es: "Ya has empezado, así que está bloqueado: cambiar de subnivel podría saltarse una prueba final.",
};

const INTRO: Record<L1, string> = {
  en: "Until the placement test exists, pick the sublevel you want to start with.",
  es: "Mientras no exista la prueba de nivel, elige el subnivel por el que quieres empezar.",
};

function loadIds(): { ids: SublevelId[]; error?: string } {
  try {
    return { ids: listSublevels().map((s) => s.id) };
  } catch (e) {
    return { ids: [], error: String(e) };
  }
}

/**
 * Stand-in for the placement test: the learner picks where to start. It sets only the current
 * sublevel, never `placement`, so the real test can still be taken once.
 */
export function Placement({ services }: { services?: Services }) {
  const settings = services?.settings;
  const [{ ids, error }] = useState(loadIds);
  const [current, setCurrent] = useState<string>();
  const [language, setLanguage] = useState<L1>();
  const [status, setStatus] = useState<Status>({ state: "idle" });

  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!services) return;
    Promise.all([services.ledger.list(), services.settings.get("gateRun")]).then(
      ([ledger, gateRun]) => setLocked(ledger.length > 0 || gateRun !== undefined),
      // What cannot be read may hold a start.
      () => setLocked(true),
    );
  }, [services]);

  useEffect(() => {
    settings?.get("currentSublevelId").then(
      // A pick made while this was loading wins.
      (saved) => setCurrent((picked) => picked ?? saved),
      (e: unknown) => setStatus({ state: "error", message: String(e) }),
    );
    // If this fails, both languages stay on screen.
    settings?.get("explanationLanguage").then(setLanguage, () => {});
  }, [settings]);

  function pick(id: SublevelId) {
    settings?.set("currentSublevelId", id).then(
      () => {
        setCurrent(id);
        setStatus({ state: "saved" });
      },
      (e: unknown) => setStatus({ state: "error", message: String(e) }),
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Placement</h1>
        <p className="text-muted-foreground">Not built yet</p>
      </header>
      {/* Both languages until the learner has chosen one. */}
      {(language ? [language] : (["en", "es"] as const)).map((l1) => (
        <p key={l1} lang={l1}>
          {INTRO[l1]}
        </p>
      ))}
      {locked &&
        (language ? [language] : (["en", "es"] as const)).map((l1) => (
          <p key={l1} lang={l1}>
            {LOCKED[l1]}
          </p>
        ))}
      <div role="group" aria-label="Starting sublevel" className="flex flex-wrap gap-2">
        {ids.map((id) => (
          <Button
            key={id}
            variant={id === current ? "default" : "outline"}
            className="focus-visible:ring-ring"
            aria-pressed={id === current}
            disabled={!settings || locked}
            onClick={() => pick(id)}
          >
            {id}
          </Button>
        ))}
      </div>
      {error && <p role="alert">The sublevels could not be read: {error}</p>}
      {!settings && <p role="status">Your choice cannot be saved yet: storage is not connected.</p>}
      {status.state === "saved" && <p role="status">Saved. You start at {current}.</p>}
      {status.state === "error" && <p role="alert">Could not read or save the choice: {status.message}</p>}
    </main>
  );
}

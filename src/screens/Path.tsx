import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import { learningPath, type PathState, type PathStep } from "@/engine/path";
import type { L1 } from "@/ports/ai-gateway";
import type { Clock } from "@/ports/clock";
import { settled } from "./session/record";
import type { Services } from "./session/types";

/** Both languages until the learner has chosen one. */
const languages = (l1: L1 | undefined): readonly L1[] => (l1 ? [l1] : ["en", "es"]);

/** Every explanation and message on this screen. Headings and buttons stay English. */
const TEXT = {
  notConnected: {
    en: "Your path cannot be shown: storage is not connected.",
    es: "No se puede mostrar tu camino: el almacenamiento no está conectado.",
  },
  loading: { en: "Loading your path…", es: "Cargando tu camino…" },
  unreadable: {
    en: "Your path could not be read. Try again, or restart Weg.",
    es: "No se ha podido leer tu camino. Inténtalo otra vez o reinicia Weg.",
  },
  about: {
    en: "Open a sublevel to read what it teaches. A score here is a practice score, not a certificate.",
    es: "Abre un subnivel para leer lo que enseña. La puntuación que aparece aquí es de práctica, no un certificado.",
  },
} satisfies Record<string, Record<L1, string>>;

const NEXT: Record<PathState["next"]["kind"], Record<L1, (id: string, hours: number) => string>> = {
  sessions: {
    en: (id, hours) => `Next step: your daily session on Today. Hours left in ${id}: ${hours}.`,
    es: (id, hours) => `Siguiente paso: tu sesión diaria en Today. Horas que quedan en ${id}: ${hours}.`,
  },
  gate: {
    en: (id, hours) =>
      `Next step: the gate test of ${id}, which is unlocked. The test itself is not built yet. Hours left in ${id}: ${hours}.`,
    es: (id, hours) =>
      `Siguiente paso: la prueba final de ${id}, que está desbloqueada. La prueba todavía no está disponible. Horas que quedan en ${id}: ${hours}.`,
  },
  finished: {
    en: () => "You have passed the last gate. The path is complete.",
    es: () => "Has superado la última prueba. El camino está completo.",
  },
};

function Explain({ id, l1 }: { id: keyof typeof TEXT; l1?: L1 }) {
  return languages(l1).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

async function read(services: Services) {
  // What the last session wrote must be in before it is read.
  await settled(services);
  const [storedId, l1, ledger, results] = await Promise.all([
    services.settings.get("currentSublevelId"),
    services.settings.get("explanationLanguage"),
    services.ledger.list(),
    services.gates?.list() ?? [],
  ]);
  return {
    l1,
    path: learningPath({ sublevels: listSublevels(), storedId, results, ledger, clock: services.clock }),
  };
}

/** The whole path (north star, section 5). It only shows: nothing can be started or skipped here. */
export function Path({ services }: { services?: Services }) {
  const [shown, setShown] = useState<Awaited<ReturnType<typeof read>>>();
  const [error, setError] = useState<string>();
  /** Counts the presses of "Try again" after a failed read. */
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!services) return;
    let gone = false;
    read(services).then(
      (result) => !gone && setShown(result),
      (e: unknown) => !gone && setError(String(e)),
    );
    return () => {
      gone = true;
    };
  }, [services, reads]);

  if (!services) {
    return (
      <Page>
        <Explain id="notConnected" />
      </Page>
    );
  }
  if (error) {
    return (
      <Page>
        <div role="alert">
          <Explain id="unreadable" />
          <p className="text-sm text-muted-foreground">{error}</p>
        </div>
        <Button
          size="lg"
          className="self-start focus-visible:ring-ring"
          autoFocus
          onClick={() => {
            setError(undefined);
            setReads((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </Page>
    );
  }
  if (!shown) {
    return (
      <Page>
        <div role="status">
          <Explain id="loading" />
        </div>
      </Page>
    );
  }

  const { path, l1 } = shown;
  const { next } = path;
  return (
    <Page>
      <div className="text-lg">
        {languages(l1).map((lang) => (
          <p key={lang} lang={lang}>
            {next.kind === "finished" ? NEXT.finished[lang]("", 0) : NEXT[next.kind][lang](next.sublevelId, next.hoursLeft)}
          </p>
        ))}
      </div>
      <div className="text-muted-foreground">
        <Explain id="about" l1={l1} />
      </div>
      <ol aria-label="Sublevels" className="ml-2 border-l-2">
        {path.steps.map((step) => (
          <Step key={step.sublevel.id} step={step} l1={l1} clock={services.clock} />
        ))}
      </ol>
    </Page>
  );
}

function label({ state, passed }: PathStep, clock: Clock): string {
  if (passed) {
    // Rounded down, so that a score is never shown higher than it was.
    return `✓ Passed, practice score ${Math.floor(passed.percent)}%, ${clock.localDay(new Date(passed.at)).key}`;
  }
  return { done: "", before: "Before your start", current: "You are here", ahead: "Not open yet" }[state];
}

function Step({ step, l1, clock }: { step: PathStep; l1?: L1; clock: Clock }) {
  const { sublevel, state } = step;
  const current = state === "current";
  return (
    <li className="relative pb-4 pl-6 last:pb-0" aria-current={current ? "step" : undefined}>
      <span
        aria-hidden="true"
        className={`absolute top-1.5 -left-[7px] size-3 rounded-full border-2 ${
          current || state === "done" ? "border-primary bg-primary" : "border-border bg-background"
        }`}
      />
      <details open={current}>
        <summary className="cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
          <h2 className="inline text-xl font-semibold">{sublevel.id}</h2>{" "}
          <span className="text-muted-foreground">{label(step, clock)}</span>
        </summary>
        <ul aria-label={`What you can do after ${sublevel.id}`} className="mt-2 list-disc space-y-2 pl-5">
          {sublevel.canDo.map((canDo) => (
            <li key={canDo.id}>
              {languages(l1).map((lang) => (
                <p key={lang} lang={lang}>
                  {canDo.statement[lang]}
                </p>
              ))}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

/** The frame every state of this screen shares. */
function Page({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Path</h1>
      {children}
    </main>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { MenschCard } from "@/components/MenschCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { Sublevel } from "@/content/types";
import { GATE_UNLOCK_PERCENT, gateUnlocked, hoursLabel, summarise } from "@/engine/ledger";
import type { L1 } from "@/ports/ai-gateway";
import type { LedgerEntry } from "@/ports/ledger-store";
import type { SessionPlan, SessionProgress } from "@/ports/session";
import { record, SaveLost } from "./session/record";
import { BLOCK_TITLES, type Services } from "./session/types";

/** Every explanation and message on this screen. Headings and buttons stay English. */
const TEXT = {
  notConnected: {
    en: "No session can be started yet: storage is not connected.",
    es: "Todavía no se puede empezar ninguna sesión: el almacenamiento no está conectado.",
  },
  loading: { en: "Loading today's session…", es: "Cargando la sesión de hoy…" },
  noPlan: { en: "Today's session could not be built.", es: "No se ha podido preparar la sesión de hoy." },
  unreadable: {
    en: "Your progress could not be read. Try again, or restart Weg.",
    es: "No se ha podido leer tu progreso. Inténtalo otra vez o reinicia Weg.",
  },
  saveLost: {
    en: "Saving did not finish, so your last changes may be missing.",
    es: "No se ha terminado de guardar, así que pueden faltar tus últimos cambios.",
  },
  sublevelUnreadable: {
    en: "Your current sublevel could not be read. Open Placement and choose it again.",
    es: "No se ha podido leer tu subnivel actual. Abre Placement y vuelve a elegirlo.",
  },
  damaged: {
    en: "Some stored entries could not be read, so Weg goes on without them. Nothing was deleted. Before anything else, close Weg and copy the folder io.github.luisfe-mt.weg (press Windows+R and type %APPDATA%), then report this.",
    es: "No se han podido leer algunos datos guardados, así que Weg sigue sin ellos. No se ha borrado nada. Antes de nada, cierra Weg y copia la carpeta io.github.luisfe-mt.weg (pulsa Windows+R y escribe %APPDATA%); después avisa del problema.",
  },
  finished: { en: "Today's session is done.", es: "La sesión de hoy está hecha." },
  gateUnlocked: {
    en: `You have done ${GATE_UNLOCK_PERCENT}% of the hours, so the gate of this sublevel is unlocked. The gate test itself is not built yet.`,
    es: `Has hecho el ${GATE_UNLOCK_PERCENT}% de las horas, así que la prueba final de este subnivel está desbloqueada. La prueba todavía no está disponible.`,
  },
} satisfies Record<string, Record<L1, string>>;

/** Both languages until the learner has chosen one. */
function Explain({ id, l1 }: { id: keyof typeof TEXT; l1?: L1 }) {
  return (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

interface Stored {
  entries: LedgerEntry[];
  progress?: SessionProgress;
  l1?: L1;
}

interface TodayProps {
  services?: Services;
  /** Today's plan, made with the progress saved so far. Missing while it is being built. */
  plan?: SessionPlan;
  /** The sublevel of the plan. */
  sublevel?: Pick<Sublevel, "id" | "hoursBudget">;
  /** Why today's session could not be built. */
  error?: string;
  onStart(): void;
  /** Builds the plan again after an error. */
  onRetry?(): void;
}

/** The home screen (north star, section 5): one action, and nothing that competes with it. */
export function Today({ services, plan, sublevel, error, onStart, onRetry }: TodayProps) {
  const [stored, setStored] = useState<Stored>();
  const [readError, setReadError] = useState<string>();
  /** Raised to read the store again: by "Try again", and after a conversation was saved. */
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!services) return;
    let cancelled = false;
    Promise.all([
      services.ledger.list(),
      services.settings.get("sessionProgress"),
      services.settings.get("explanationLanguage"),
    ]).then(
      ([entries, progress, l1]) => {
        if (!cancelled) setStored({ entries, progress, l1 });
      },
      (e: unknown) => {
        if (!cancelled) setReadError(String(e));
      },
    );
    return () => {
      cancelled = true;
    };
    // A new plan means something was written since, so it is read again.
  }, [services, plan, reads]);

  const l1 = stored?.l1;

  const tryAgain = (retry: () => void) => (
    <Button size="lg" className="self-start focus-visible:ring-ring" autoFocus onClick={retry}>
      Try again
    </Button>
  );

  if (error) {
    const alert =
      error === String(new SaveLost())
        ? { id: "saveLost" as const }
        : error.startsWith("SublevelUnreadable:")
          ? { id: "sublevelUnreadable" as const }
          : { id: "noPlan" as const, detail: error };
    return (
      <Page alert={alert} l1={l1}>
        {onRetry && tryAgain(onRetry)}
      </Page>
    );
  }
  if (readError) {
    return (
      <Page alert={{ id: "unreadable", detail: readError }}>
        {tryAgain(() => {
          setReadError(undefined);
          setReads((n) => n + 1);
          onRetry?.();
        })}
      </Page>
    );
  }
  if (!services) {
    return (
      <Page>
        <Explain id="notConnected" />
        <Button size="lg" disabled>
          Start
        </Button>
      </Page>
    );
  }
  if (!stored || !plan || !sublevel) {
    return (
      <Page>
        <div role="status">
          <Explain id="loading" l1={l1} />
        </div>
      </Page>
    );
  }

  const { totalSeconds } = summarise(stored.entries, services.clock, sublevel.id);
  const hours = hoursLabel(totalSeconds, sublevel.hoursBudget);
  const percent = Math.min(100, (100 * totalSeconds) / (sublevel.hoursBudget * 3600));
  const finished = plan.blocks.every((block) => block.done);
  // A learner who stopped inside block 1 has no finished block yet, only saved progress.
  const { progress } = stored;
  const started =
    plan.blocks.some((block) => block.done) ||
    (progress?.day === plan.day &&
      progress.sublevelId === plan.sublevelId &&
      (progress.blockIndex > 0 || progress.secondsDone > 0));

  const damaged = services.damaged?.() ?? [];

  return (
    <Page>
      {damaged.length > 0 && (
        <div role="alert">
          <Explain id="damaged" l1={l1} />
          <p className="text-sm text-muted-foreground">{damaged.join(", ")}</p>
        </div>
      )}
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Sublevel {sublevel.id}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="text-lg">{hours}</p>
            <Progress
              value={percent}
              aria-label="Hours done in this sublevel"
              aria-valuenow={Math.floor(percent)}
              aria-valuetext={hours}
              className="*:transition-none"
            />
          </div>
          {gateUnlocked(totalSeconds, sublevel.hoursBudget) && (
            <div>
              <Explain id="gateUnlocked" l1={l1} />
            </div>
          )}
          <ol aria-label="Today's blocks" className="flex flex-col gap-1 text-lg">
            {plan.blocks.map((block) => (
              <li key={block.kind} className="flex justify-between gap-4">
                <span>{BLOCK_TITLES[block.kind]}</span>
                <span className="text-muted-foreground">{`${block.minutes} min${block.done ? ", done" : ""}`}</span>
              </li>
            ))}
          </ol>
          {finished ? (
            <div role="status" className="text-lg">
              <Explain id="finished" l1={l1} />
            </div>
          ) : (
            // Focused when it appears, so Enter starts the session.
            <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={onStart}>
              {started ? "Resume" : "Start"}
            </Button>
          )}
        </CardContent>
      </Card>
      <MenschCard
        sublevelId={sublevel.id}
        entries={stored.entries}
        clock={services.clock}
        ledger={services.ledger}
        save={(write) => record(services, write)}
        l1={l1}
        onSaved={() => setReads((n) => n + 1)}
      />
    </Page>
  );
}

/** The frame every state of this screen shares. */
function Page({
  children,
  alert,
  l1,
}: {
  children?: ReactNode;
  alert?: { id: keyof typeof TEXT; detail?: string };
  l1?: L1;
}) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-6 p-8">
      <h1 className="text-4xl font-semibold tracking-tight">Today</h1>
      {alert && (
        <div role="alert">
          <Explain id={alert.id} l1={l1} />
          <p className="text-sm text-muted-foreground">{alert.detail}</p>
        </div>
      )}
      {children}
    </main>
  );
}

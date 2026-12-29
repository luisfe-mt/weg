import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { listSublevels } from "@/content/curriculum";
import { thisMonday, weeklyPatterns, weeklyTime, type ErrorPattern, type Week } from "@/engine/progress";
import type { L1 } from "@/ports/ai-gateway";
import type { GateOutcome, GateResult } from "@/ports/gate-store";
import type { Skill } from "@/ports/ledger-store";
import { settled } from "./session/record";
import type { Services } from "./session/types";
import { YourData } from "./settings/YourData";

/** How many weeks of hours are listed: two months, so that the screen stays readable. */
const WEEKS_SHOWN = 8;

/** Both languages until the learner has chosen one. */
const languages = (l1: L1 | undefined): readonly L1[] => (l1 ? [l1] : ["en", "es"]);

/** Every explanation and message on this screen. Headings and buttons stay English. */
const TEXT = {
  notConnected: {
    en: "Your progress cannot be shown: storage is not connected.",
    es: "No se puede mostrar tu progreso: el almacenamiento no está conectado.",
  },
  loading: { en: "Loading your progress…", es: "Cargando tu progreso…" },
  unreadable: {
    en: "Your progress could not be read. Try again, or restart Weg.",
    es: "No se ha podido leer tu progreso. Inténtalo otra vez o reinicia Weg.",
  },
  damaged: {
    en: "Some stored entries could not be read, so Weg goes on without them. Nothing was deleted. Before anything else, close Weg and copy the folder io.github.luisfe-mt.weg (press Windows+R and type %APPDATA%), then report this.",
    es: "No se han podido leer algunos datos guardados, así que Weg sigue sin ellos. No se ha borrado nada. Antes de nada, cierra Weg y copia la carpeta io.github.luisfe-mt.weg (pulsa Windows+R y escribe %APPDATA%); después avisa del problema.",
  },
  empty: {
    en: "There is nothing to show yet. After your first session on Today, your time and your mistakes appear here.",
    es: "Todavía no hay nada que mostrar. Después de tu primera sesión en Today, aquí aparecen tu tiempo y tus errores.",
  },
  weeks: { en: "Weeks run from Monday to Sunday.", es: "Las semanas van de lunes a domingo." },
  noTime: { en: "No time counted yet.", es: "Todavía no se ha contado tiempo." },
  noErrors: { en: "No mistakes noted this week.", es: "No hay errores anotados esta semana." },
  practice: {
    en: "These are practice scores, not a certificate.",
    es: "Son puntuaciones de práctica, no un certificado.",
  },
} satisfies Record<string, Record<L1, string>>;

const SKILLS: Record<Skill, Record<L1, string>> = {
  srs: { en: "Words", es: "Vocabulario" },
  grammar: { en: "Grammar", es: "Gramática" },
  input: { en: "Reading", es: "Lectura" },
  speaking: { en: "Speaking", es: "Expresión oral" },
  writing: { en: "Writing", es: "Expresión escrita" },
  gate: { en: "Gate test", es: "Prueba final" },
  mensch: { en: "Conversation with a person", es: "Conversación con una persona" },
};

const TAGS: Record<Extract<ErrorPattern["subject"], { kind: "tag" }>["tag"], Record<L1, string>> = {
  case: { en: "Case", es: "Caso" },
  gender: { en: "Gender", es: "Género" },
  "word-order": { en: "Word order", es: "Orden de las palabras" },
  "verb-form": { en: "Verb form", es: "Forma del verbo" },
  spelling: { en: "Spelling", es: "Ortografía" },
  lexical: { en: "Choice of word", es: "Elección de la palabra" },
  punctuation: { en: "Punctuation", es: "Puntuación" },
};

const FORGOTTEN: Record<L1, string> = { en: "Forgotten words", es: "Palabras olvidadas" };
const GRAMMAR: Record<L1, string> = { en: "Grammar point", es: "Punto de gramática" };
const MISTAKES: Record<L1, (count: number) => string> = {
  en: (n) => (n === 1 ? "1 mistake" : `${n} mistakes`),
  es: (n) => (n === 1 ? "1 error" : `${n} errores`),
};
const UNCONFIRMED: Record<L1, (count: number) => string> = {
  en: (n) => `${n} of them without a sure correction`,
  es: (n) => `${n} sin una corrección segura`,
};
const WEEK_OF: Record<L1, (monday: string) => string> = {
  en: (monday) => `Week of ${monday}`,
  es: (monday) => `Semana del ${monday}`,
};
const SCORE: Record<L1, (percent: number) => string> = {
  en: (percent) => `practice score ${percent}%`,
  es: (percent) => `puntuación de práctica ${percent}%`,
};
const OUTCOMES: Record<GateOutcome, Record<L1, string>> = {
  pass: { en: "passed", es: "superada" },
  fail: { en: "not passed", es: "no superada" },
  "needs-review": { en: "not decided yet", es: "todavía sin decidir" },
};

function Explain({ id, l1 }: { id: keyof typeof TEXT; l1?: L1 }) {
  return languages(l1).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

/** A label in each language shown, one line each. */
function Lines({ l1, text }: { l1?: L1; text(lang: L1): string }) {
  return languages(l1).map((lang) => (
    <span key={lang} lang={lang} className="block">
      {text(lang)}
    </span>
  ));
}

const UNDER_A_MINUTE: Record<L1, string> = { en: "less than 1 min", es: "menos de 1 min" };

/** Only full minutes count, as with the hours on Today. */
function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

async function read(services: Services) {
  // What the last session wrote must be in before it is read.
  await settled(services);
  const [l1, ledger, errors, results] = await Promise.all([
    services.settings.get("explanationLanguage"),
    services.ledger.list(),
    services.errors.list(),
    services.gates.list(),
  ]);
  const points = new Map(listSublevels().flatMap((s) => s.grammar.map((point) => [point.id, point.title])));
  return {
    l1,
    points,
    monday: thisMonday(services.clock),
    weeks: weeklyTime(ledger, services.clock),
    patterns: weeklyPatterns(errors, services.clock),
    // The store lists the oldest first.
    results: [...results].reverse(),
    empty: ledger.length === 0 && errors.length === 0 && results.length === 0,
  };
}

type Shown = Awaited<ReturnType<typeof read>>;

/** Where the hours went and what keeps going wrong (north star, section 5). No goals, no rewards. */
export function Progress({ services }: { services?: Services }) {
  const [shown, setShown] = useState<Shown>();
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
        {/* The export reads for itself, so it may work when this screen's read did not. */}
        <YourData services={services} exportsOnly />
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

  const { l1 } = shown;
  // Entries left out of a read make the numbers too low, so it has to be said.
  const damaged = services.damaged?.() ?? [];
  return (
    <Page>
      {damaged.length > 0 && (
        <div role="alert">
          <Explain id="damaged" l1={l1} />
          <p className="text-sm text-muted-foreground">{damaged.join(", ")}</p>
        </div>
      )}
      {shown.empty ? (
        // Entries that could not be read are not a first week: the message above says what happened.
        damaged.length === 0 && (
          <div>
            <Explain id="empty" l1={l1} />
          </div>
        )
      ) : (
        <>
          <Hours weeks={shown.weeks} monday={shown.monday} l1={l1} />
          <Patterns patterns={shown.patterns} points={shown.points} l1={l1} />
          {shown.results.length > 0 && <Gates results={shown.results} services={services} l1={l1} />}
        </>
      )}
      <YourData services={services} l1={l1} exportsOnly />
    </Page>
  );
}

function Hours({ weeks, monday, l1 }: { weeks: Week[]; monday: string; l1?: L1 }) {
  return (
    <section aria-labelledby="progress-hours" className="flex flex-col gap-3">
      <h2 id="progress-hours" className="text-xl font-semibold">
        Hours per skill per week
      </h2>
      <div className="text-muted-foreground">
        <Explain id={weeks.length > 0 ? "weeks" : "noTime"} l1={l1} />
      </div>
      {weeks.slice(0, WEEKS_SHOWN).map((week) => {
        const current = week.monday === monday;
        return (
          <div key={week.monday}>
            <h3 className="font-semibold">
              {current ? "This week" : <Lines l1={l1} text={(lang) => WEEK_OF[lang](week.monday)} />}
            </h3>
            <dl className="divide-y">
              {(Object.keys(SKILLS) as Skill[])
                .filter((skill) => week.seconds[skill] > 0)
                .map((skill) => (
                  <div key={skill} className="flex justify-between gap-4 py-1">
                    <dt>
                      <Lines l1={l1} text={(lang) => SKILLS[skill][lang]} />
                    </dt>
                    <dd className="tabular-nums">
                      {week.seconds[skill] < 60 ? (
                        <Lines l1={l1} text={(lang) => UNDER_A_MINUTE[lang]} />
                      ) : (
                        duration(week.seconds[skill])
                      )}
                    </dd>
                  </div>
                ))}
            </dl>
          </div>
        );
      })}
    </section>
  );
}

function Patterns({ patterns, points, l1 }: { patterns: ErrorPattern[]; points: Shown["points"]; l1?: L1 }) {
  const name = ({ subject }: ErrorPattern, lang: L1) => {
    if (subject.kind === "tag") return TAGS[subject.tag][lang];
    if (subject.kind === "forgotten-word") return FORGOTTEN[lang];
    // A point the course no longer has keeps its id, which is better than dropping the mistakes.
    return `${GRAMMAR[lang]}: ${points.get(subject.grammarPointId)?.[lang] ?? subject.grammarPointId}`;
  };
  return (
    <section aria-labelledby="progress-patterns" className="flex flex-col gap-3">
      <h2 id="progress-patterns" className="text-xl font-semibold">
        Error patterns this week
      </h2>
      {patterns.length === 0 ? (
        <div>
          <Explain id="noErrors" l1={l1} />
        </div>
      ) : (
        <ul className="divide-y">
          {patterns.map((pattern) => (
            <li key={JSON.stringify(pattern.subject)} className="py-2">
              <Lines
                l1={l1}
                text={(lang) =>
                  `${name(pattern, lang)}: ${MISTAKES[lang](pattern.count)}` +
                  (pattern.unconfirmed > 0 ? ` (${UNCONFIRMED[lang](pattern.unconfirmed)})` : "")
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Gates({ results, services, l1 }: { results: GateResult[]; services: Services; l1?: L1 }) {
  return (
    <section aria-labelledby="progress-gates" className="flex flex-col gap-3">
      <h2 id="progress-gates" className="text-xl font-semibold">
        Gate results
      </h2>
      <div className="text-muted-foreground">
        <Explain id="practice" l1={l1} />
      </div>
      <ul className="divide-y">
        {results.map((result) => (
          <li key={result.id} className="py-2">
            <Lines
              l1={l1}
              text={(lang) =>
                // Rounded down, so that a score is never shown higher than it was.
                `${result.sublevelId}, ${services.clock.localDay(new Date(result.at)).key}: ` +
                `${SCORE[lang](Math.floor(result.totalPercent))}, ${OUTCOMES[result.outcome][lang]}`
              }
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The frame every state of this screen shares. */
function Page({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Progress</h1>
      {children}
    </main>
  );
}

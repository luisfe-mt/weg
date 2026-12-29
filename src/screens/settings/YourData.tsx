import { useState } from "react";
import { Button } from "@/components/ui/button";
import { sanitizeAiText } from "@/lib/sanitize";
import type { L1 } from "@/ports/ai-gateway";
import type { ExportFailure } from "@/ports/data-export";
import type { Services } from "@/screens/session/types";
import { DeleteAll } from "./DeleteAll";

const FAILURES: Record<ExportFailure, { en: string; es: string }> = {
  "not-built": { en: "The Anki file could not be put together.", es: "No se ha podido crear el archivo de Anki." },
  "not-written": {
    en: "The file could not be written to the Downloads folder.",
    es: "No se ha podido escribir el archivo en la carpeta Descargas.",
  },
};

const TEXT = {
  about: {
    en: "Save your own copy to your Downloads folder. The JSON file holds your cards, progress, texts, attempts, gate practice scores and settings. It holds no API key and no recordings.",
    es: "Guarda tu propia copia en la carpeta Descargas. El archivo JSON contiene tus tarjetas, tu progreso, los textos, los intentos, las puntuaciones de práctica de las pruebas y los ajustes. No contiene ninguna clave API ni grabaciones.",
  },
  anki: {
    en: "The Anki file holds your words. In Anki, choose File, then Import. The review dates are not carried over.",
    es: "El archivo de Anki contiene tus palabras. En Anki, elige Archivo y después Importar. Las fechas de repaso no se copian.",
  },
  failed: { en: "The export did not work.", es: "La exportación no ha funcionado." },
  saved: { en: "Saved:", es: "Guardado:" },
  cards: { en: "Cards in the file:", es: "Tarjetas en el archivo:" },
  skipped: { en: "Left out, no longer in the course:", es: "Sin incluir, ya no están en el curso:" },
};

/** What an unexpected error says, without anything that could be a key or name the user. */
function detail(message: string): string {
  return (
    sanitizeAiText(message)
      // Drive and server paths, to the end of the line or a double quote: a user name may hold
      // spaces and apostrophes.
      .replace(/(?:[A-Za-z]:|\\|\/)[\\/][^\n"]*/g, "[path]")
      .replace(/[\w-]{20,}/g, "[…]")
      .slice(0, 300)
  );
}

type Result = { path: string; cards?: number; skipped?: number } | { error: string };

interface Props {
  services?: Services;
  l1?: L1;
  /** Progress offers the exports alone: deleting everything stays in Settings. */
  exportsOnly?: boolean;
}

export function YourData({ services, l1, exportsOnly }: Props) {
  const data = services?.dataExport;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const languages = l1 ? [l1] : (["en", "es"] as const);

  function run(exporting: () => Promise<Result>) {
    setBusy(true);
    setResult(undefined);
    exporting()
      .then(setResult, (e: unknown) => setResult({ error: e instanceof Error ? e.message : String(e) }))
      .finally(() => setBusy(false));
  }

  return (
    <section className="flex flex-col items-start gap-3">
      <h2 className="text-xl font-semibold">Your data</h2>
      {(["about", "anki"] as const).flatMap((id) =>
        languages.map((lang) => (
          <p key={id + lang} lang={lang}>
            {TEXT[id][lang]}
          </p>
        )),
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!data || busy} onClick={() => run(async () => ({ path: await data!.json() }))}>
          Export all data (JSON)
        </Button>
        <Button variant="outline" disabled={!data || busy} onClick={() => run(() => data!.anki(l1 ?? "en"))}>
          Export words to Anki
        </Button>
      </div>
      {/* Always in the page, so that screen readers announce what is put in it. */}
      <div aria-live="polite" className="break-all">
        {result &&
          "path" in result &&
          languages.map((lang) => (
            <div key={lang} lang={lang}>
              <p>
                {TEXT.saved[lang]} {result.path}
              </p>
              {result.cards !== undefined && (
                <p>
                  {TEXT.cards[lang]} {result.cards}
                </p>
              )}
              {!!result.skipped && (
                <p>
                  {TEXT.skipped[lang]} {result.skipped}
                </p>
              )}
            </div>
          ))}
      </div>
      {result && "error" in result && (
        <div role="alert" className="rounded-md border-2 border-destructive p-3">
          {languages.map((lang) => (
            <div key={lang} lang={lang}>
              <p>{TEXT.failed[lang]}</p>
              {Object.hasOwn(FAILURES, result.error) && <p>{FAILURES[result.error as ExportFailure][lang]}</p>}
            </div>
          ))}
          {!Object.hasOwn(FAILURES, result.error) && (
            <p lang="en" className="text-sm break-all text-muted-foreground">
              {detail(result.error)}
            </p>
          )}
        </div>
      )}
      {!exportsOnly && <DeleteAll data={data} l1={l1} />}
    </section>
  );
}

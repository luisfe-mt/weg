import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import type { Services } from "@/screens/session/types";
import { DeleteAll } from "./DeleteAll";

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
};

type Result = { path: string; cards?: number; skipped?: number } | { error: string };

export function YourData({ services, l1 }: { services?: Services; l1?: L1 }) {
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
        {result && "path" in result && (
          <>
            <p>Saved: {result.path}</p>
            {result.cards !== undefined && <p>Cards in the file: {result.cards}</p>}
            {!!result.skipped && <p>Left out, no longer in the course: {result.skipped}</p>}
          </>
        )}
      </div>
      {result && "error" in result && (
        <div role="alert" className="rounded-md border-2 border-destructive p-3">
          {languages.map((lang) => (
            <p key={lang} lang={lang}>
              {TEXT.failed[lang]}
            </p>
          ))}
          <p>{result.error}</p>
        </div>
      )}
      <DeleteAll data={data} l1={l1} />
    </section>
  );
}

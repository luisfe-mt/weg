import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import type { DataExport } from "@/ports/data-export";

const WORD = "DELETE";

const TEXT = {
  lost: {
    en: "This deletes your cards, progress, texts, attempts, gate practice scores, settings, recordings, downloaded models and saved API keys. It cannot be undone. Export your data first if you want to keep a copy.",
    es: "Esto borra tus tarjetas, tu progreso, los textos, los intentos, las puntuaciones de práctica de las pruebas, los ajustes, las grabaciones, los modelos descargados y las claves API guardadas. No se puede deshacer. Exporta antes tus datos si quieres guardar una copia.",
  },
  stays: {
    en: "Files you exported stay in your Downloads folder.",
    es: "Los archivos que has exportado se quedan en la carpeta Descargas.",
  },
  type: { en: `Type ${WORD} to confirm.`, es: `Escribe ${WORD} para confirmar.` },
  left: {
    en: "Not everything could be deleted. The list shows what is left. Close Weg, open it again and try once more.",
    es: "No se ha podido borrar todo. La lista muestra lo que queda. Cierra Weg, ábrelo de nuevo e inténtalo otra vez.",
  },
  done: { en: "Everything was deleted. Weg restarts.", es: "Se ha borrado todo. Weg se reinicia." },
};

export function DeleteAll({ data, l1 }: { data?: DataExport; l1?: L1 }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<string[]>();
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // The keyboard stays where the learner is working.
  useEffect(() => {
    if (open) field.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const say = (id: keyof typeof TEXT) =>
    (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
      <p key={lang} lang={lang}>
        {TEXT[id][lang]}
      </p>
    ));

  function close() {
    setOpen(false);
    setTyped("");
  }

  function confirm(event: FormEvent) {
    event.preventDefault();
    if (!data || busy || typed !== WORD) return;
    setBusy(true);
    setLeft(undefined);
    data
      .deleteAll()
      .then(setLeft, (e: unknown) => setLeft([e instanceof Error ? e.message : String(e)]))
      .finally(() => setBusy(false));
  }

  if (!open) {
    return (
      <Button ref={opener} variant="outline" disabled={!data} onClick={() => setOpen(true)}>
        Delete all data…
      </Button>
    );
  }
  return (
    <form
      aria-label="Delete all data"
      className="flex flex-col items-start gap-3 rounded-md border-2 border-destructive p-3"
      onSubmit={confirm}
      onKeyDown={(event) => event.key === "Escape" && !busy && close()}
    >
      {say("lost")}
      {say("stays")}
      <label className="flex flex-col gap-1">
        {say("type")}
        <input
          ref={field}
          className="rounded-md border px-3 py-2"
          value={typed}
          autoComplete="off"
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" disabled={busy || typed !== WORD}>
          Delete everything
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
      </div>
      {left && (
        <div role="alert" className="break-all">
          {say(left.length ? "left" : "done")}
          <ul className="list-disc pl-5">
            {left.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

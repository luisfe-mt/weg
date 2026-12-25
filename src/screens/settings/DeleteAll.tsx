import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertDialog } from "radix-ui";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import type { DataExport, Leftover } from "@/ports/data-export";

const WORD = "DELETE";

const TEXT = {
  lost: {
    en: "This deletes your cards, progress, texts, attempts, gate practice scores, settings, recordings, downloaded models and saved API keys. It cannot be undone. Export your data first if you want to keep a copy.",
    es: "Esto borra tus tarjetas, tu progreso, los textos, los intentos, las puntuaciones de práctica de las pruebas, los ajustes, las grabaciones, los modelos descargados y las claves API guardadas. No se puede deshacer. Exporta antes tus datos si quieres guardar una copia.",
  },
  stays: {
    en: "Files you exported stay in your Downloads folder. Recordings are in no export, so they are gone for good. The cache of the Weg window stays on this computer. A key you saved for an older provider address before this version may stay in the Windows Credential Manager. Close any other Weg window first.",
    es: "Los archivos que has exportado se quedan en la carpeta Descargas. Las grabaciones no están en ninguna exportación, así que se pierden para siempre. La caché de la ventana de Weg se queda en este equipo. Una clave que guardaste para una dirección de proveedor anterior, antes de esta versión, puede quedarse en el Administrador de credenciales de Windows. Cierra antes cualquier otra ventana de Weg.",
  },
  deleting: { en: "Deleting your data. Wait a moment.", es: "Borrando tus datos. Espera un momento." },
  type: { en: `Type ${WORD} to confirm.`, es: `Escribe ${WORD} para confirmar.` },
  left: {
    en: "Not everything could be deleted. Restart Weg, then try once more. This is left:",
    es: "No se ha podido borrar todo. Reinicia Weg e inténtalo otra vez. Queda esto:",
  },
  onlyOldKeys: {
    en: "Your data in Weg was deleted. One thing is left for you to do. Then restart Weg.",
    es: "Se han borrado tus datos en Weg. Te queda una cosa por hacer. Después, reinicia Weg.",
  },
  nothing: {
    en: "Nothing was deleted. Restart Weg, then try once more.",
    es: "No se ha borrado nada. Reinicia Weg e inténtalo otra vez.",
  },
  done: { en: "Your data in Weg was deleted. Weg restarts.", es: "Se han borrado tus datos en Weg. Weg se reinicia." },
};

const LEFT: Record<Leftover["kind"], { en: string; es: string }> = {
  key: { en: "The API key for", es: "La clave API de" },
  folder: { en: "The folder", es: "La carpeta" },
  file: { en: "The file", es: "El archivo" },
  "old-keys": {
    en: "API keys may remain, because the list of their addresses could not be read. In Windows, open Credential Manager, then Windows Credentials, and remove every entry whose name ends in .io.github.luisfe-mt.weg.",
    es: "Puede que queden claves API, porque no se ha podido leer la lista de sus direcciones. En Windows, abre el Administrador de credenciales, luego Credenciales de Windows, y quita todas las entradas cuyo nombre termine en .io.github.luisfe-mt.weg.",
  },
};

/** Added to "old-keys" when the list of addresses is gone, so no later run can mention them. */
const NOT_AGAIN = { en: "Weg does not report it again.", es: "Weg no volverá a avisar de ello." };

export function DeleteAll({ data, l1 }: { data?: DataExport; l1?: L1 }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  /** "nothing": Rust deleted nothing. */
  const [left, setLeft] = useState<Leftover[] | "nothing">();
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const dialog = useRef<HTMLDivElement>(null);

  // The keyboard stays where the learner is working.
  useEffect(() => {
    if (open) field.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const languages = l1 ? [l1] : (["en", "es"] as const);
  /** The sentence above the list, for how the deletion ended. */
  const ending = (result: Leftover[] | "nothing"): keyof typeof TEXT => {
    if (result === "nothing") return "nothing";
    if (!result.length) return "done";
    // Trying once more cannot find keys whose addresses are lost.
    return result.every(({ kind }) => kind === "old-keys") ? "onlyOldKeys" : "left";
  };
  const say = (id: keyof typeof TEXT) =>
    languages.map((lang) => (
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
    // Stays busy: the database is closed now, and Weg restarts, here or by the button.
    data.deleteAll().then(setLeft, () => setLeft("nothing"));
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
      {/* Modal from the first moment: the database is closing, and no other part of Weg may be
          used or lose what is left by being left. */}
      <AlertDialog.Root open={busy}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-background" />
          <AlertDialog.Content
            ref={dialog}
            className="fixed inset-0 z-50 flex flex-col items-start gap-3 overflow-auto p-8 break-all"
            // With no button yet, the focus would stay behind the dialog.
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              dialog.current?.focus();
            }}
          >
            <AlertDialog.Title className="text-xl font-semibold">{left ? "Restart Weg" : "Deleting…"}</AlertDialog.Title>
            <AlertDialog.Description asChild>
              <div aria-live="polite">
                {say(left ? ending(left) : "deleting")}
              </div>
            </AlertDialog.Description>
            <ul className="list-disc pl-5">
              {Array.isArray(left) &&
                left.map(({ kind, name }) =>
                  languages.map((lang) => (
                    <li key={lang + kind + name} lang={lang}>
                      {LEFT[kind][lang]} {name}
                      {/* The list is kept while a key is left, or if it could not be deleted. */}
                      {kind === "old-keys" &&
                        !left.some((other) => other.kind === "key" || other.name.includes("key-addresses.")) &&
                        ` ${NOT_AGAIN[lang]}`}
                    </li>
                  )),
                )}
            </ul>
            {left && (
              <AlertDialog.Action asChild>
                <Button type="button" autoFocus onClick={() => void data?.restart()}>
                  Restart now
                </Button>
              </AlertDialog.Action>
            )}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </form>
  );
}

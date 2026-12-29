import { useEffect, useRef, useState, type FormEvent } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sanitizeAiText } from "@/lib/sanitize";
import type { L1 } from "@/ports/ai-gateway";
import { numberSave, useKeyFailures } from "./keyFailures";
import { failureOf, PROVIDER_PROBLEMS, type Failure } from "./provider-problem";
import { About } from "./settings/About";
import { YourData } from "./settings/YourData";
import type { Services } from "./session/types";
import { notSaved, record, SAVE_LIMIT_MS, SaveLost } from "./session/record";
import { within } from "@/lib/within";

const GROQ_URL = "https://api.groq.com/openai/v1";
// North star section 6: a session is about 75 minutes. Issue #40 allows 45 to 120.
const MIN_MINUTES = 45;
const MAX_MINUTES = 120;
const DEFAULT_MINUTES = 75;

/** Every explanation and message on this screen. Headings, labels and buttons stay English. */
const TEXT = {
  notConnected: {
    en: "Nothing can be saved yet: storage is not connected.",
    es: "Todavía no se puede guardar nada: el almacenamiento no está conectado.",
  },
  // Approved word for word by LuisFe on 24 Dec 2026 (#105). Change it only with a new approval.
  sent: {
    en: "When you are online, Weg sends the text or audio of one task to the AI provider you chose. A task can include the list of German words you already know. Weg also sends the texts you write, and the written form of what you say, to LanguageTool (api.languagetool.org) to check the grammar. Apart from that, your progress and your recordings stay on this computer.",
    es: "Cuando hay conexión, Weg envía el texto o el audio de una tarea al proveedor de IA que hayas elegido. Una tarea puede incluir la lista de palabras alemanas que ya conoces. Weg también envía los textos que escribes, y la versión escrita de lo que dices, a LanguageTool (api.languagetool.org) para revisar la gramática. Aparte de eso, tu progreso y tus grabaciones se quedan en este equipo.",
  },
  providerSaved: { en: "Provider saved.", es: "Proveedor guardado." },
  providerNotSaved: {
    en: "The provider was not saved. Check the address: it starts with https://, or with http://localhost or http://127.0.0.1 for a server on this computer.",
    es: "No se ha guardado el proveedor. Revisa la dirección: empieza por https://, o por http://localhost o http://127.0.0.1 si el servidor está en este equipo.",
  },
  providerUnreadable: {
    en: "The saved provider could not be read. Restart Weg, or save the provider again.",
    es: "No se ha podido leer el proveedor guardado. Reinicia Weg o guarda el proveedor otra vez.",
  },
  providerFirst: { en: "Save the provider first.", es: "Primero guarda el proveedor." },
  localKey: {
    en: "A server on this computer needs no real key, but Weg needs one of at least 8 characters. Type any, for example local-server.",
    es: "Un servidor en este equipo no necesita una clave real, pero Weg pide una de al menos 8 caracteres. Escribe cualquiera, por ejemplo local-server.",
  },
  noGroqKey: {
    en: "No key saved. Create a free key at console.groq.com, paste it below and save it.",
    es: "No hay ninguna clave guardada. Crea una clave gratuita en console.groq.com, pégala abajo y guárdala.",
  },
  noKey: {
    en: "No key saved for this address. Paste the key from your provider below and save it.",
    es: "No hay ninguna clave guardada para esta dirección. Pega abajo la clave de tu proveedor y guárdala.",
  },
  keySaved: { en: "Your key is saved.", es: "Tu clave está guardada." },
  keyReplaced: {
    en: "New key saved. It replaced the old one.",
    es: "Se ha guardado la clave nueva. Ha sustituido a la anterior.",
  },
  keyDeleted: { en: "Key deleted.", es: "Clave borrada." },
  keyEmpty: { en: "Paste a key first.", es: "Primero pega una clave." },
  keyKept: {
    en: "Nothing was pasted, so your saved key has not changed.",
    es: "No se ha pegado nada, así que tu clave guardada no ha cambiado.",
  },
  providerUnsure: {
    en: "Weg does not know yet whether the provider was saved. Wait a moment, restart Weg and check which provider is shown here.",
    es: "Weg todavía no sabe si se ha guardado el proveedor. Espera un momento, reinicia Weg y mira aquí qué proveedor aparece.",
  },
  keyUnsure: {
    en: "Weg does not know yet whether the key was saved. Wait a moment, restart Weg and look here: if no key is saved, paste it again. If you were replacing a key, paste the new one again: the saved one may still be the old one.",
    es: "Weg todavía no sabe si se ha guardado la clave. Espera un momento, reinicia Weg y mira aquí: si no hay ninguna clave guardada, pégala otra vez. Si estabas cambiando la clave, pega la nueva otra vez: la guardada puede ser todavía la antigua.",
  },
  keyUnsureEarlier: {
    en: "Weg does not know yet whether the key for your earlier provider was saved. Wait a moment, restart Weg, choose that provider and look whether a key is saved. If you were replacing a key, paste the new one again: the saved one may still be the old one.",
    es: "Weg todavía no sabe si se ha guardado la clave de tu proveedor anterior. Espera un momento, reinicia Weg, elige ese proveedor y mira si hay una clave guardada. Si estabas cambiando la clave, pega la nueva otra vez: la guardada puede ser todavía la antigua.",
  },
  keyDeleteUnsure: {
    en: "Weg does not know yet whether the key was deleted. Wait a moment, restart Weg and look here: if the key is still saved, delete it again.",
    es: "Weg todavía no sabe si se ha borrado la clave. Espera un momento, reinicia Weg y mira aquí: si la clave sigue guardada, bórrala otra vez.",
  },
  settingsUnsure: {
    en: "Weg does not know yet whether this was saved. Wait a moment, restart Weg and check it here.",
    es: "Weg todavía no sabe si esto se ha guardado. Espera un momento, reinicia Weg y compruébalo aquí.",
  },
  keyNotSavedEarlier: {
    en: "The key for your earlier provider was not saved. To try again, choose that provider, save it and paste the key again.",
    es: "No se ha guardado la clave de tu proveedor anterior. Para volver a intentarlo, elige ese proveedor, guárdalo y pega la clave otra vez.",
  },
  keyNotSaved: {
    en: "The key was not saved. Copy it again, all of it and without spaces, and paste it here. If it still fails, restart Weg.",
    es: "No se ha guardado la clave. Cópiala otra vez, entera y sin espacios, y pégala aquí. Si sigue fallando, reinicia Weg.",
  },
  keyStoreUnavailable: {
    en: "The Windows Credential Manager could not be used, so Weg cannot tell whether a key is saved. Restart Weg, or restart the computer.",
    es: "No se ha podido usar el Administrador de credenciales de Windows, así que Weg no sabe si hay una clave guardada. Reinicia Weg o el equipo.",
  },
  keyNotDeleted: {
    en: "The key was not deleted. Restart Weg and try again.",
    es: "No se ha borrado la clave. Reinicia Weg e inténtalo otra vez.",
  },
  oldKey: {
    en: "A key for your earlier provider is still stored on this computer. If you no longer need it, delete it.",
    es: "La clave de tu proveedor anterior sigue guardada en este equipo. Si ya no la necesitas, bórrala.",
  },
  checkSends: {
    en: "“Check key” sends a short test request to your provider.",
    es: "«Check key» envía una pequeña petición de prueba a tu proveedor.",
  },
  checking: { en: "Checking…", es: "Comprobando…" },
  checkWorks: { en: "The provider accepted the key.", es: "El proveedor ha aceptado la clave." },
  checkNoKey: {
    en: "No key was found for this provider. Paste your key and save it.",
    es: "No se ha encontrado ninguna clave para este proveedor. Pega tu clave y guárdala.",
  },
  ...PROVIDER_PROBLEMS,
  // On this screen the key can be said to be below.
  "key-refused": {
    en: "The AI provider refused your key. Paste it again below and save it.",
    es: "El proveedor de IA ha rechazado tu clave. Pégala otra vez abajo y guárdala.",
  },
  offlineHelp: {
    en: "While offline mode is on, Weg sends nothing to the AI provider or to LanguageTool. Words, grammar, shadowing and a reading text you already have still work; what you write is saved but not checked.",
    es: "Con el modo sin conexión, Weg no envía nada al proveedor de IA ni a LanguageTool. Las palabras, la gramática, la repetición en voz alta y un texto de lectura que ya tengas siguen funcionando; lo que escribes se guarda sin revisar.",
  },
  offlineUnreadable: {
    en: "The offline setting could not be read, so nothing is sent. Set it again here.",
    es: "No se ha podido leer el ajuste del modo sin conexión, así que no se envía nada. Vuelve a elegirlo aquí.",
  },
  checkUnclear: {
    en: "The provider answered, but not in a usable way, so Weg cannot tell whether the key works. Try again later.",
    es: "El proveedor ha respondido, pero la respuesta no sirve, así que Weg no sabe si la clave funciona. Inténtalo más tarde.",
  },
  checkOfflineMode: {
    en: "Offline mode is on, so nothing was sent. Turn it off to check the key.",
    es: "El modo sin conexión está activado, así que no se ha enviado nada. Desactívalo para comprobar la clave.",
  },
  checkRateLimited: {
    en: "The provider is limiting requests. Wait a minute and try again.",
    es: "El proveedor está limitando las peticiones. Espera un minuto e inténtalo otra vez.",
  },
  checkNotMade: {
    en: "The key could not be checked today. It stays saved; try again after the next update or tomorrow.",
    es: "Hoy no se ha podido comprobar la clave. Sigue guardada; inténtalo después de la próxima actualización o mañana.",
  },
  checkFailed: {
    en: "The check failed. Restart Weg and try again.",
    es: "La comprobación ha fallado. Reinicia Weg e inténtalo otra vez.",
  },
  minutesHelp: {
    en: "How long one daily session takes: 45 to 120 minutes.",
    es: "Cuánto dura la sesión diaria: de 45 a 120 minutos.",
  },
  minutesDefault: {
    en: "Not saved yet: 75 minutes is only the default. Press “Save minutes” to keep it.",
    es: "Todavía sin guardar: 75 minutos es solo el valor inicial. Pulsa «Save minutes» para guardarlo.",
  },
  minutesEdited: {
    en: "Not saved yet. Press “Save minutes” to keep this value.",
    es: "Todavía sin guardar. Pulsa «Save minutes» para guardar este valor.",
  },
  minutesInvalid: {
    en: "Not saved. Enter a whole number from 45 to 120.",
    es: "No se ha guardado. Escribe un número entero entre 45 y 120.",
  },
  saved: { en: "Saved.", es: "Guardado." },
  settingsUnreadable: {
    en: "Your settings could not be read. Restart Weg.",
    es: "No se han podido leer tus ajustes. Reinicia Weg.",
  },
  settingsNotSaved: {
    en: "Not saved. Try again, or restart Weg.",
    es: "No se ha guardado. Inténtalo otra vez o reinicia Weg.",
  },
} satisfies Record<string, Record<L1, string>>;

type TextId = keyof typeof TEXT;
type Notice = { id: TextId; detail?: string };
/** Shows a message in the one status region, or empties it. */
type Say = (id: TextId | undefined) => void;

const CHECK_FAILURES: Record<Failure, TextId> = {
  "no-key": "checkNoKey",
  "key-refused": "key-refused",
  "provider-fault": "provider-fault",
  "request-refused": "request-refused",
  offline: "checkOfflineMode",
  "rate-limited": "checkRateLimited",
  "role-blocked": "checkNotMade",
  "budget-exceeded": "checkNotMade",
  "invalid-output": "checkUnclear",
};

/** An error's message as plain text, without the key should anything ever repeat it. */
function errorText(error: unknown, key?: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return sanitizeAiText(key ? message.replaceAll(key, "[key]") : message, 300);
}

/** True for text that "Save minutes" accepts. */
function isLength(minutes: string | undefined): boolean {
  const value = Number(minutes);
  return Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES;
}

/** The record with those entries left out. */
function without<T>(record: Record<string, T>, drop: (key: string, value: T) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([key, value]) => !drop(key, value)));
}

const INPUT =
  "rounded-md border border-input bg-background px-3 py-2 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring";
const RING = "focus-visible:ring-ring";

/** Both languages until the learner has chosen one. */
function Explain({ id, l1 }: { id: TextId; l1?: L1 }) {
  return (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

/** A problem: a border and a sign set it apart from explanations, not only a colour. */
function Alert({ notice, l1 }: { notice?: Notice; l1?: L1 }) {
  if (!notice) return null;
  return (
    <div role="alert" className="flex gap-3 rounded-md border-2 border-destructive p-3">
      <TriangleAlert aria-hidden="true" className="mt-1 size-5 shrink-0" />
      <div>
        <Explain id={notice.id} l1={l1} />
        {notice.detail && <p className="text-sm text-muted-foreground">{notice.detail}</p>}
      </div>
    </div>
  );
}

/** The limit of `record`, but not its queue: one provider's save must not wait behind another's. */
const limited = <T,>(work: Promise<T>) => within(work, SAVE_LIMIT_MS, new SaveLost());

/** The provider and its key (ADR 0003). The key lives only in the password field and in Rust. */
function AiProvider({
  services,
  l1,
  say,
  setCheckRunning,
}: {
  services?: Services;
  l1?: L1;
  say: Say;
  setCheckRunning: (running: boolean) => void;
}) {
  const provider = services?.provider;
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<string>();
  const [savingProvider, setSavingProvider] = useState(false);
  const [custom, setCustom] = useState(false);
  const [url, setUrl] = useState("");
  // By address, so a slow answer about one provider is never shown for another.
  const [keys, setKeys] = useState<Record<string, boolean | "unreadable">>({});
  const [providerAlert, setProviderAlert] = useState<Notice>();
  const [keyAlert, setKeyAlert] = useState<Notice>();
  const [checkAlert, setCheckAlert] = useState<Notice>();
  const [failedSaves, setFailedSaves] = useKeyFailures(provider);
  const heading = useRef<HTMLHeadingElement>(null);
  // Uncontrolled on purpose: the key is never React state or a DOM attribute.
  const keyField = useRef<HTMLInputElement>(null);
  // `saved` for code that runs after waiting: its message may be about an earlier provider.
  const current = useRef<string>(undefined);
  // The addresses a key is being saved for.
  const savingKeys = useRef(new Set<string>());
  // Counts checks, so that an answer about an earlier key or provider is dropped.
  const latestCheck = useRef(0);
  const checking = useRef(false);

  function show(address: string) {
    current.current = address;
    setSaved(address);
  }

  async function readKey(address: string) {
    const answer = await provider?.hasKey(address).catch(() => "unreadable" as const);
    if (answer !== undefined) setKeys((known) => ({ ...known, [address]: answer }));
  }

  useEffect(() => {
    provider
      ?.getProvider()
      .then(async (address) => {
        if (!address) return;
        show(address);
        if (address !== GROQ_URL) {
          setCustom(true);
          setUrl(address);
        }
        await readKey(address);
      })
      .catch((e: unknown) => setProviderAlert({ id: "providerUnreadable", detail: errorText(e) }))
      .finally(() => setLoading(false));
    // show and readKey only wrap `provider` and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  function forgetCheck() {
    latestCheck.current++;
    checking.current = false;
    setCheckAlert(undefined);
    setCheckRunning(false);
    say(undefined);
  }

  async function saveProvider(event: FormEvent) {
    event.preventDefault();
    if (!provider || savingProvider) return;
    const wanted = custom ? url : GROQ_URL;
    setSavingProvider(true);
    setProviderAlert(undefined);
    // Failures on the screen now. One that arrives during this save is not among them.
    const seen = failedSaves;
    say(undefined);
    try {
      await limited(provider.setProvider(wanted));
      // Rust stores one spelling of the address. The provider is saved even if reading it fails.
      const address = (await provider.getProvider().catch(() => undefined)) ?? wanted;
      if (address !== current.current) {
        // A key pasted for the last provider must not go to this one.
        if (keyField.current) keyField.current.value = "";
        setKeyAlert(undefined);
        setFailedSaves((all) => without(all, (other, failed) => seen[other] === failed));
        forgetCheck();
      }
      show(address);
      if (custom) setUrl(address);
      say("providerSaved");
      await readKey(address);
    } catch (e) {
      setProviderAlert({ id: notSaved(e, "providerNotSaved", "providerUnsure"), detail: errorText(e) });
    } finally {
      setSavingProvider(false);
    }
  }

  async function saveKey(event: FormEvent) {
    event.preventDefault();
    const field = keyField.current;
    if (!provider || !saved || !field) return;
    const key = field.value.trim();
    field.value = "";
    field.focus();
    if (!key) {
      // A second press of the button finds the field already empty.
      if (savingKeys.current.has(saved)) return;
      if (hasKey === true) say("keyKept");
      else setKeyAlert({ id: "keyEmpty" });
      return;
    }
    forgetCheck();
    setKeyAlert(undefined);
    setFailedSaves((all) => without(all, (address) => address === saved));
    const replaces = hasKey === true;
    savingKeys.current.add(saved);
    const isNewest = numberSave(provider, saved);
    try {
      await limited(provider.saveKey(saved, key));
      if (current.current === saved) say(replaces ? "keyReplaced" : "keySaved");
    } catch (e) {
      const failed = { detail: errorText(e, key), unsure: e instanceof SaveLost };
      if (isNewest()) setFailedSaves((all) => ({ ...all, [saved]: failed }));
    }
    await readKey(saved);
    savingKeys.current.delete(saved);
  }

  async function deleteKey(address: string) {
    if (!provider) return;
    // The button pressed is about to disappear, and a closed key field cannot take the focus.
    (unsaved || savingProvider ? heading : keyField).current?.focus();
    // A running check is about the current key, so deleting an old one leaves it running.
    if (address === current.current) forgetCheck();
    else say(undefined);
    setKeyAlert(undefined);
    setFailedSaves((all) => without(all, (other) => other === address));
    const shown = current.current;
    try {
      await limited(provider.deleteKey(address));
      if (current.current === shown) say("keyDeleted");
    } catch (e) {
      if (current.current === shown) setKeyAlert({ id: notSaved(e, "keyNotDeleted", "keyDeleteUnsure"), detail: errorText(e) });
    }
    await readKey(address);
  }

  async function checkKey() {
    if (!services || checking.current) return;
    checking.current = true;
    const run = ++latestCheck.current;
    setCheckAlert(undefined);
    say(undefined);
    setCheckRunning(true);
    let failure: Notice | undefined;
    try {
      const lang = l1 ?? "en";
      await services.ai.complete("coach", { level: "A1", sublevel: "A1.1", l1: lang, lang, text: "Ich lerne Deutsch." });
    } catch (e) {
      const id = CHECK_FAILURES[failureOf(e) as Failure] ?? "checkFailed";
      failure = { id, detail: errorText(e) };
    }
    if (run !== latestCheck.current) return;
    checking.current = false;
    setCheckRunning(false);
    setCheckAlert(failure);
    if (!failure) say("checkWorks");
  }

  const hasKey = saved ? keys[saved] : undefined;
  // The key form works only while it shows the provider that is chosen and typed above.
  const unsaved = saved !== (custom ? url : GROQ_URL);
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(saved ?? "");
  // The check sends Groq's model names, so elsewhere a good key could be called wrong.
  const canCheck = hasKey === true && saved === GROQ_URL;
  const oldAddresses = Object.keys(keys).filter((address) => address !== saved && keys[address] === true);

  return (
    <section aria-labelledby="ai-heading" className="flex flex-col gap-4">
      <h2 id="ai-heading" ref={heading} tabIndex={-1} className="text-xl font-semibold">
        AI provider
      </h2>
      <Explain id="sent" l1={l1} />

      {/* noValidate: the browser's own bubble would hide our message in two languages. */}
      <form onSubmit={saveProvider} noValidate>
        <fieldset disabled={!provider || loading} className="flex flex-col items-start gap-2">
          <legend className="sr-only">Provider</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={!custom} onChange={() => setCustom(false)} />
            Groq (free)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={custom} onChange={() => setCustom(true)} />
            Another OpenAI-compatible provider
          </label>
          {custom && (
            <label className="flex w-full flex-col gap-1">
              Base URL
              <input
                type="url"
                className={INPUT}
                placeholder="https://example.com/v1"
                spellCheck={false}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
          )}
          <Button type="submit" className={RING}>
            Save provider
          </Button>
        </fieldset>
      </form>
      <Alert notice={providerAlert} l1={l1} />

      {saved && (
        <p className="break-all">
          Saved provider: <span className="font-medium">{saved}</span>
        </p>
      )}
      {unsaved && <Explain id="providerFirst" l1={l1} />}
      {hasKey === true && <p>Key saved</p>}
      {hasKey === false && <Explain id={saved === GROQ_URL ? "noGroqKey" : "noKey"} l1={l1} />}
      {hasKey === "unreadable" && <Alert notice={{ id: "keyStoreUnavailable" }} l1={l1} />}
      {local && <Explain id="localKey" l1={l1} />}

      <form onSubmit={saveKey}>
        <fieldset disabled={unsaved || savingProvider} className="flex flex-col items-start gap-2">
          <legend className="sr-only">Key</legend>
          <label className="flex w-full flex-col gap-1">
            <span className="break-all">{saved ? `API key for ${saved}` : "API key"}</span>
            <input ref={keyField} type="password" className={INPUT} autoComplete="off" spellCheck={false} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className={RING}>
              Save key
            </Button>
            {canCheck && (
              <Button type="button" variant="outline" className={RING} onClick={checkKey}>
                Check key
              </Button>
            )}
            {hasKey === true && (
              <Button type="button" variant="outline" className={RING} onClick={() => deleteKey(saved!)}>
                Delete key
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      <Alert notice={keyAlert} l1={l1} />
      {Object.entries(failedSaves).map(([address, { detail, unsure }]) => (
        <Alert
          key={address}
          notice={
            address === saved
              ? { id: unsure ? "keyUnsure" : "keyNotSaved", detail }
              : { id: unsure ? "keyUnsureEarlier" : "keyNotSavedEarlier", detail: `${address}: ${detail}` }
          }
          l1={l1}
        />
      ))}
      {canCheck && <Explain id="checkSends" l1={l1} />}
      <Alert notice={checkAlert} l1={l1} />

      {oldAddresses.map((address) => (
        <div key={address}>
          <Explain id="oldKey" l1={l1} />
          <p className="break-all">{address}</p>
          <Button variant="outline" className={RING} onClick={() => deleteKey(address)}>
            Delete old key
          </Button>
        </div>
      ))}
    </section>
  );
}

function DailyMinutes({ services, l1, say }: { services?: Services; l1?: L1; say: Say }) {
  const settings = services?.settings;
  const [minutes, setMinutes] = useState<string>();
  // True while the number shown is only the default.
  const [unset, setUnset] = useState(false);
  // What the field held when it was read or last saved.
  const [kept, setKept] = useState<string>();
  const [alert, setAlert] = useState<Notice>();

  useEffect(() => {
    settings?.get("dailyMinutes").then(
      (saved) => {
        setUnset(saved === undefined);
        setMinutes(String(saved ?? DEFAULT_MINUTES));
        setKept(String(saved ?? DEFAULT_MINUTES));
      },
      (e: unknown) => {
        setMinutes(String(DEFAULT_MINUTES));
        setKept(String(DEFAULT_MINUTES));
        setAlert({ id: "settingsUnreadable", detail: errorText(e) });
      },
    );
  }, [settings]);

  function save(event: FormEvent) {
    event.preventDefault();
    say(undefined);
    if (!isLength(minutes)) {
      setAlert({ id: "minutesInvalid" });
      return;
    }
    setAlert(undefined);
    if (!services) return;
    record(services, () => services.settings.set("dailyMinutes", Number(minutes)), "dailyMinutes").then(
      () => {
        setUnset(false);
        setKept(minutes);
        say("saved");
      },
      (e: unknown) => setAlert({ id: notSaved(e, "settingsNotSaved", "settingsUnsure"), detail: errorText(e) }),
    );
  }

  return (
    <section aria-labelledby="minutes-heading" className="flex flex-col gap-4">
      <h2 id="minutes-heading" className="text-xl font-semibold">
        Daily session
      </h2>
      <Explain id="minutesHelp" l1={l1} />
      {/* noValidate: the browser's own bubble would hide our message in two languages. */}
      <form onSubmit={save} noValidate>
        <fieldset disabled={minutes === undefined} className="flex flex-wrap items-end gap-2">
          <legend className="sr-only">Daily minutes</legend>
          <label className="flex flex-col gap-1">
            Daily minutes
            <input
              type="number"
              className={INPUT}
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              value={minutes ?? ""}
              onChange={(e) => {
                setMinutes(e.target.value);
                setAlert(undefined);
                say(undefined);
              }}
            />
          </label>
          <Button type="submit" className={RING}>
            Save minutes
          </Button>
        </fieldset>
      </form>
      {minutes !== kept ? (
        isLength(minutes) && <Explain id="minutesEdited" l1={l1} />
      ) : (
        unset && <Explain id="minutesDefault" l1={l1} />
      )}
      <Alert notice={alert} l1={l1} />
    </section>
  );
}

function OfflineMode({ services, l1, say }: { services?: Services; l1?: L1; say: Say }) {
  const settings = services?.settings;
  const [on, setOn] = useState<boolean>();
  const [alert, setAlert] = useState<Notice>();

  useEffect(() => {
    settings?.get("offlineMode").then(
      (saved) => setOn(saved === true),
      (e: unknown) => {
        // Unread, nothing is sent, so the box shows that.
        setOn(true);
        setAlert({ id: "offlineUnreadable", detail: errorText(e) });
      },
    );
  }, [settings]);

  function change(wanted: boolean) {
    say(undefined);
    if (!services) return;
    record(services, () => services.settings.set("offlineMode", wanted), "offlineMode").then(
      () => {
        setOn(wanted);
        setAlert(undefined);
        say("saved");
      },
      (e: unknown) => setAlert({ id: notSaved(e, "settingsNotSaved", "settingsUnsure"), detail: errorText(e) }),
    );
  }

  return (
    <section aria-labelledby="offline-heading" className="flex flex-col gap-4">
      <h2 id="offline-heading" className="text-xl font-semibold">
        Connection
      </h2>
      <label className="flex items-center gap-2">
        <input type="checkbox" disabled={on === undefined} checked={on ?? false} onChange={(e) => change(e.target.checked)} />
        Offline mode
      </label>
      <Explain id="offlineHelp" l1={l1} />
      <Alert notice={alert} l1={l1} />
    </section>
  );
}

export function Settings({ services }: { services?: Services }) {
  const settings = services?.settings;
  const [l1, setL1] = useState<L1>();
  const [languageAlert, setLanguageAlert] = useState<Notice>();
  const [status, say] = useState<TextId>();
  // Apart from `status`, so that saving something else does not hide a running key check.
  const [checkRunning, setCheckRunning] = useState(false);

  useEffect(() => {
    settings?.get("explanationLanguage").then(
      // A pick made while this was loading wins.
      (saved) => setL1((picked) => picked ?? saved),
      (e: unknown) => setLanguageAlert({ id: "settingsUnreadable", detail: errorText(e) }),
    );
  }, [settings]);

  function pickLanguage(language: L1) {
    say(undefined);
    setLanguageAlert(undefined);
    if (!services) return;
    record(services, () => services.settings.set("explanationLanguage", language), "explanationLanguage").then(
      () => {
        setL1(language);
        say("saved");
      },
      (e: unknown) => setLanguageAlert({ id: notSaved(e, "settingsNotSaved", "settingsUnsure"), detail: errorText(e) }),
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-8 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      {!services && <Explain id="notConnected" l1={l1} />}

      <section className="flex flex-col gap-4">
        <fieldset disabled={!settings} className="flex flex-col items-start gap-2">
          <legend className="mb-2 text-xl font-semibold">Explanation language</legend>
          {(
            [
              ["en", "English"],
              ["es", "Español"],
            ] as const
          ).map(([value, name]) => (
            <label key={value} lang={value} className="flex items-center gap-2">
              <input type="radio" name="language" checked={l1 === value} onChange={() => pickLanguage(value)} />
              {name}
            </label>
          ))}
        </fieldset>
        <Alert notice={languageAlert} l1={l1} />
      </section>

      <DailyMinutes services={services} l1={l1} say={say} />
      <OfflineMode services={services} l1={l1} say={say} />
      <AiProvider services={services} l1={l1} say={say} setCheckRunning={setCheckRunning} />
      <YourData services={services} l1={l1} />
      <About l1={l1} />

      {/* Always in the page, so that screen readers announce what is put in it. */}
      <div role="status" className="sticky bottom-0 bg-background py-2 font-medium">
        {checkRunning && <Explain id="checking" l1={l1} />}
        {status && <Explain id={status} l1={l1} />}
      </div>
    </main>
  );
}

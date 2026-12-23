import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { sanitizeAiText } from "@/lib/sanitize";
import type { AiError, AiFailureKind, L1 } from "@/ports/ai-gateway";
import type { Services } from "./session/types";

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
  sent: {
    en: "When you are online, Weg sends the text or audio of one task to the AI provider you chose. Texts you write are also sent to LanguageTool (api.languagetool.org) to check the grammar. Your progress and recordings stay on this computer.",
    es: "Cuando hay conexión, Weg envía el texto o el audio de una sola tarea al proveedor de IA que hayas elegido. Los textos que escribes también se envían a LanguageTool (api.languagetool.org) para revisar la gramática. Tu progreso y tus grabaciones se quedan en este ordenador.",
  },
  providerSaved: { en: "Provider saved.", es: "Proveedor guardado." },
  providerNotSaved: {
    en: "The provider was not saved. Check the address: it starts with https://, or with http://localhost or http://127.0.0.1 for a server on this computer.",
    es: "No se ha guardado el proveedor. Revisa la dirección: empieza por https://, o por http://localhost o http://127.0.0.1 si el servidor está en este ordenador.",
  },
  providerUnreadable: {
    en: "The saved provider could not be read. Restart Weg, or save the provider again.",
    es: "No se ha podido leer el proveedor guardado. Reinicia Weg o guarda el proveedor otra vez.",
  },
  providerFirst: { en: "Save a provider first.", es: "Primero guarda un proveedor." },
  localKey: {
    en: "A server on this computer needs no real key, but Weg needs one of at least 8 characters. Type any, for example local-server.",
    es: "Un servidor en este ordenador no necesita una clave real, pero Weg pide una de al menos 8 caracteres. Escribe cualquiera, por ejemplo local-server.",
  },
  noGroqKey: {
    en: "No key saved. Create a free key at console.groq.com, paste it below and save it.",
    es: "No hay ninguna clave guardada. Crea una clave gratuita en console.groq.com, pégala abajo y guárdala.",
  },
  noKey: {
    en: "No key saved for this address. Paste the key from your provider below and save it.",
    es: "No hay ninguna clave guardada para esta dirección. Pega abajo la clave de tu proveedor y guárdala.",
  },
  keyEmpty: { en: "Paste a key first.", es: "Primero pega una clave." },
  keyNotSaved: {
    en: "The key was not saved. Copy it again, all of it and without spaces, and paste it here. If it still fails, restart Weg.",
    es: "No se ha guardado la clave. Cópiala otra vez, entera y sin espacios, y pégala aquí. Si sigue fallando, reinicia Weg.",
  },
  keyStoreUnavailable: {
    en: "The Windows Credential Manager could not be used, so Weg cannot tell whether a key is saved. Restart Weg, or restart the computer.",
    es: "No se ha podido usar el Administrador de credenciales de Windows, así que Weg no sabe si hay una clave guardada. Reinicia Weg o el ordenador.",
  },
  keyNotDeleted: {
    en: "The key was not deleted. Restart Weg and try again.",
    es: "No se ha borrado la clave. Reinicia Weg e inténtalo otra vez.",
  },
  oldKey: {
    en: "A key for your earlier provider is still stored on this computer. If you no longer need it, delete it.",
    es: "La clave de tu proveedor anterior sigue guardada en este ordenador. Si ya no la necesitas, bórrala.",
  },
  checkSends: {
    en: "“Check key” sends one short test sentence to your provider.",
    es: "«Check key» envía una frase corta de prueba a tu proveedor.",
  },
  checking: { en: "Checking…", es: "Comprobando…" },
  checkWorks: { en: "The provider accepted the key.", es: "El proveedor ha aceptado la clave." },
  checkNoKey: {
    en: "No key was found for this provider. Paste your key and save it.",
    es: "No se ha encontrado ninguna clave para este proveedor. Pega tu clave y guárdala.",
  },
  checkRefused: {
    en: "The provider refused the request. The key may be wrong: copy it again and save it. If the key is right, check the address or try later.",
    es: "El proveedor ha rechazado la petición. Puede que la clave sea incorrecta: cópiala otra vez y guárdala. Si la clave es correcta, revisa la dirección o inténtalo más tarde.",
  },
  checkNetwork: {
    en: "The provider could not be reached. Check your internet connection (or that your local server is running) and try again.",
    es: "No se ha podido conectar con el proveedor. Revisa tu conexión a internet (o que tu servidor local esté en marcha) e inténtalo otra vez.",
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
type Notice = { id: TextId; alert?: boolean; detail?: string };

/** How a failed key check reads. An unusable answer still means the provider accepted the key. */
const CHECK_FAILURES: Record<AiFailureKind, Notice> = {
  "no-key": { id: "checkNoKey", alert: true },
  http: { id: "checkRefused", alert: true },
  network: { id: "checkNetwork", alert: true },
  offline: { id: "checkOfflineMode", alert: true },
  "rate-limited": { id: "checkRateLimited", alert: true },
  "role-blocked": { id: "checkNotMade", alert: true },
  "budget-exceeded": { id: "checkNotMade", alert: true },
  "invalid-output": { id: "checkWorks" },
};

/** An error's message as plain text, without the key should anything ever repeat it. */
function errorText(error: unknown, key?: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return sanitizeAiText(key ? message.replaceAll(key, "[key]") : message, 300);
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

function Message({ notice, l1, children }: { notice?: Notice; l1?: L1; children?: ReactNode }) {
  if (!notice) return null;
  return (
    <div role={notice.alert ? "alert" : "status"}>
      <Explain id={notice.id} l1={l1} />
      {notice.detail && <p className="text-sm text-muted-foreground">{notice.detail}</p>}
      {children}
    </div>
  );
}

/** The provider and its key (ADR 0003). The key lives only in the password field and in Rust. */
function AiProvider({ services, l1 }: { services?: Services; l1?: L1 }) {
  const provider = services?.provider;
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<string>();
  const [custom, setCustom] = useState(false);
  const [url, setUrl] = useState("");
  // By address, so a slow answer about one provider is never shown for another.
  const [keys, setKeys] = useState<Record<string, boolean | "unreadable">>({});
  const [providerNotice, setProviderNotice] = useState<Notice>();
  const [keyNotice, setKeyNotice] = useState<Notice>();
  const [check, setCheck] = useState<Notice>();
  // Uncontrolled on purpose: the key is never React state or a DOM attribute.
  const keyField = useRef<HTMLInputElement>(null);
  // Counts checks, so that an answer about an earlier key or provider is dropped.
  const latestCheck = useRef(0);

  async function readKey(address: string) {
    const answer = await provider?.hasKey(address).catch(() => "unreadable" as const);
    if (answer !== undefined) setKeys((known) => ({ ...known, [address]: answer }));
  }

  useEffect(() => {
    provider
      ?.getProvider()
      .then(async (address) => {
        if (!address) return;
        setSaved(address);
        if (address !== GROQ_URL) {
          setCustom(true);
          setUrl(address);
        }
        await readKey(address);
      })
      .catch((e: unknown) => setProviderNotice({ id: "providerUnreadable", alert: true, detail: errorText(e) }))
      .finally(() => setLoading(false));
    // readKey only wraps `provider`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  function forgetCheck() {
    latestCheck.current++;
    setCheck(undefined);
  }

  async function saveProvider(event: FormEvent) {
    event.preventDefault();
    if (!provider) return;
    const wanted = custom ? url : GROQ_URL;
    try {
      await provider.setProvider(wanted);
      // Rust stores one spelling of the address, and files the key under it.
      const address = (await provider.getProvider()) ?? wanted;
      if (address !== saved) {
        // A key pasted for the last provider must not go to this one.
        if (keyField.current) keyField.current.value = "";
        setKeyNotice(undefined);
        forgetCheck();
      }
      setSaved(address);
      if (custom) setUrl(address);
      setProviderNotice({ id: "providerSaved" });
      await readKey(address);
    } catch (e) {
      setProviderNotice({ id: "providerNotSaved", alert: true, detail: errorText(e) });
    }
  }

  async function saveKey(event: FormEvent) {
    event.preventDefault();
    const field = keyField.current;
    if (!provider || !saved || !field) return;
    const key = field.value.trim();
    field.value = "";
    field.focus();
    forgetCheck();
    if (!key) {
      setKeyNotice({ id: "keyEmpty", alert: true });
      return;
    }
    try {
      await provider.saveKey(saved, key);
      setKeyNotice(undefined);
    } catch (e) {
      setKeyNotice({ id: "keyNotSaved", alert: true, detail: errorText(e, key) });
    }
    await readKey(saved);
  }

  async function deleteKey(address: string) {
    if (!provider) return;
    // The button pressed is about to disappear.
    keyField.current?.focus();
    forgetCheck();
    try {
      await provider.deleteKey(address);
      setKeyNotice(undefined);
    } catch (e) {
      setKeyNotice({ id: "keyNotDeleted", alert: true, detail: errorText(e) });
    }
    await readKey(address);
  }

  async function checkKey() {
    if (!services || check?.id === "checking") return;
    const run = ++latestCheck.current;
    setCheck({ id: "checking" });
    let result: Notice = { id: "checkWorks" };
    try {
      const lang = l1 ?? "en";
      await services.ai.complete("coach", { level: "A1", sublevel: "A1.1", l1: lang, lang, text: "Ich lerne Deutsch." });
    } catch (e) {
      const known = CHECK_FAILURES[(e as Partial<AiError>).kind as AiFailureKind];
      result = known ?? { id: "checkFailed", alert: true };
      if (result.alert) result = { ...result, detail: errorText(e) };
    }
    if (run === latestCheck.current) setCheck(result);
  }

  const hasKey = saved ? keys[saved] : undefined;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(saved ?? "");
  const oldAddresses = Object.keys(keys).filter((address) => address !== saved && keys[address] === true);

  return (
    <section aria-labelledby="ai-heading" className="flex flex-col gap-4">
      <h2 id="ai-heading" className="text-xl font-semibold">
        AI provider
      </h2>
      <Explain id="sent" l1={l1} />

      <form onSubmit={saveProvider}>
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
      <Message notice={providerNotice} l1={l1} />

      {saved ? (
        <p className="break-all">
          Saved provider: <span className="font-medium">{saved}</span>
        </p>
      ) : (
        <Explain id="providerFirst" l1={l1} />
      )}
      {hasKey === true && <p role="status">Key saved</p>}
      {hasKey === false && <Message notice={{ id: saved === GROQ_URL ? "noGroqKey" : "noKey" }} l1={l1} />}
      {hasKey === "unreadable" && <Message notice={{ id: "keyStoreUnavailable", alert: true }} l1={l1} />}
      {local && <Explain id="localKey" l1={l1} />}

      <form onSubmit={saveKey}>
        <fieldset disabled={!saved} className="flex flex-col items-start gap-2">
          <legend className="sr-only">Key</legend>
          <label className="flex w-full flex-col gap-1">
            API key
            <input ref={keyField} type="password" className={INPUT} autoComplete="off" spellCheck={false} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className={RING}>
              Save key
            </Button>
            {hasKey === true && (
              <>
                <Button type="button" variant="outline" className={RING} onClick={checkKey}>
                  Check key
                </Button>
                <Button type="button" variant="outline" className={RING} onClick={() => deleteKey(saved!)}>
                  Delete key
                </Button>
              </>
            )}
          </div>
        </fieldset>
      </form>
      <Message notice={keyNotice} l1={l1} />
      {hasKey === true && <Explain id="checkSends" l1={l1} />}
      <Message notice={check} l1={l1} />

      {oldAddresses.map((address) => (
        <Message key={address} notice={{ id: "oldKey" }} l1={l1}>
          <p className="break-all">{address}</p>
          <Button variant="outline" className={RING} onClick={() => deleteKey(address)}>
            Delete old key
          </Button>
        </Message>
      ))}
    </section>
  );
}

function DailyMinutes({ services, l1 }: { services?: Services; l1?: L1 }) {
  const settings = services?.settings;
  const [minutes, setMinutes] = useState<string>();
  const [notice, setNotice] = useState<Notice>();

  useEffect(() => {
    settings?.get("dailyMinutes").then(
      (saved) => setMinutes(String(saved ?? DEFAULT_MINUTES)),
      (e: unknown) => {
        setMinutes(String(DEFAULT_MINUTES));
        setNotice({ id: "settingsUnreadable", alert: true, detail: errorText(e) });
      },
    );
  }, [settings]);

  function save(event: FormEvent) {
    event.preventDefault();
    const value = Number(minutes);
    if (!Number.isInteger(value) || value < MIN_MINUTES || value > MAX_MINUTES) {
      setNotice({ id: "minutesInvalid", alert: true });
      return;
    }
    settings?.set("dailyMinutes", value).then(
      () => setNotice({ id: "saved" }),
      (e: unknown) => setNotice({ id: "settingsNotSaved", alert: true, detail: errorText(e) }),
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
                setNotice(undefined);
              }}
            />
          </label>
          <Button type="submit" className={RING}>
            Save minutes
          </Button>
        </fieldset>
      </form>
      <Message notice={notice} l1={l1} />
    </section>
  );
}

export function Settings({ services }: { services?: Services }) {
  const settings = services?.settings;
  const [l1, setL1] = useState<L1>();
  const [languageNotice, setLanguageNotice] = useState<Notice>();

  useEffect(() => {
    settings?.get("explanationLanguage").then(
      // A pick made while this was loading wins.
      (saved) => setL1((picked) => picked ?? saved),
      (e: unknown) => setLanguageNotice({ id: "settingsUnreadable", alert: true, detail: errorText(e) }),
    );
  }, [settings]);

  function pickLanguage(language: L1) {
    settings?.set("explanationLanguage", language).then(
      () => {
        setL1(language);
        setLanguageNotice({ id: "saved" });
      },
      (e: unknown) => setLanguageNotice({ id: "settingsNotSaved", alert: true, detail: errorText(e) }),
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-8 p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      {!services && <Message notice={{ id: "notConnected" }} l1={l1} />}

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
        <Message notice={languageNotice} l1={l1} />
      </section>

      <DailyMinutes services={services} l1={l1} />
      <AiProvider services={services} l1={l1} />
    </main>
  );
}

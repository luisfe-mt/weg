import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
// The version the installer is built with.
import { version } from "../../../src-tauri/tauri.conf.json";

const TEXT = {
  data: {
    en: "Weg is free, and its own code is under the MIT licence. Its word lists and parts of its course plan build on the work of these projects:",
    es: "Weg es gratuito y su propio código tiene la licencia MIT. Sus listas de palabras y partes de su plan de curso se basan en el trabajo de estos proyectos:",
  },
  failed: {
    en: "The licences could not be shown. Restart Weg and try again.",
    es: "No se han podido mostrar las licencias. Reinicia Weg e inténtalo otra vez.",
  },
};

// The short credit, always in sight (ADR 0007). The full one is in the notices.
const CREDITS = [
  "Wiktionary contributors, English and German editions, the English data through kaikki.org (CC BY-SA 4.0)",
  "Leipzig Corpora Collection (CC BY 4.0)",
  "OpenThesaurus, openthesaurus.de (CC BY-SA 4.0)",
  "Deutsch im Blick, COERLL, University of Texas at Austin (CC BY 4.0)",
];

// import() keeps the long file out of the start-up bundle.
const readNotices = () => import("../../../THIRD_PARTY_NOTICES.md?raw").then((file) => file.default);

export function About({ l1, load = readNotices }: { l1?: L1; load?: () => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const [notices, setNotices] = useState<string>();
  const [failed, setFailed] = useState(false);
  const languages = l1 ? [l1] : (["en", "es"] as const);
  const say = (id: keyof typeof TEXT) =>
    languages.map((lang) => (
      <p key={lang} lang={lang}>
        {TEXT[id][lang]}
      </p>
    ));

  function toggle() {
    setOpen(!open);
    if (open || notices !== undefined) return;
    setFailed(false);
    load().then(setNotices, () => setFailed(true));
  }

  return (
    <section aria-labelledby="about-heading" className="flex flex-col items-start gap-3">
      <h2 id="about-heading" className="text-xl font-semibold">
        About
      </h2>
      <p>Weg {version}</p>
      {say("data")}
      <ul className="list-disc pl-5">
        {CREDITS.map((credit) => (
          <li key={credit}>{credit}</li>
        ))}
      </ul>
      <Button variant="outline" className="focus-visible:ring-ring" aria-expanded={open} onClick={toggle}>
        Third-party licences
      </Button>
      {open && failed && <div role="alert">{say("failed")}</div>}
      {open && notices !== undefined && (
        // Focusable, so that the keyboard can scroll it.
        <pre
          tabIndex={0}
          aria-label="Third-party notices"
          className="max-h-96 w-full overflow-auto whitespace-pre-wrap break-words rounded-md border border-input p-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {notices}
        </pre>
      )}
    </section>
  );
}

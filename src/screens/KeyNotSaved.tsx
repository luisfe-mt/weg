import { useEffect, useState } from "react";
import type { L1 } from "@/ports/ai-gateway";
import { useKeyFailures } from "./keyFailures";
import type { Services } from "./session/types";

const TEXT = {
  en: "Your API key was not saved. Open Settings to try again.",
  es: "No se ha guardado tu clave de API. Abre Settings para volver a intentarlo.",
};

/** For saves that were only given up on: they may still arrive. */
const UNSURE = {
  en: "Weg does not know yet whether your API key was saved. Open Settings to check.",
  es: "Weg todavía no sabe si se ha guardado tu clave de API. Abre Settings para comprobarlo.",
};

/** Said on the other screens, for a save that failed after the learner had left Settings. */
export function KeyNotSaved({ services }: { services?: Services }) {
  const [failures] = useKeyFailures(services?.provider);
  const failed = Object.keys(failures).length > 0;
  const text = Object.values(failures).every((failure) => failure.unsure) ? UNSURE : TEXT;
  const [l1, setL1] = useState<L1>();
  useEffect(() => {
    // Both languages until one is chosen, or when it cannot be read.
    if (failed) services?.settings.get("explanationLanguage").then(setL1, () => {});
  }, [services, failed]);

  if (!failed) return null;
  return (
    <div role="alert" className="border-b-2 border-destructive p-3 text-center">
      {(l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
        <p key={lang} lang={lang}>
          {text[lang]}
        </p>
      ))}
    </div>
  );
}

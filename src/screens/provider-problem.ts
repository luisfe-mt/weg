// What a failed call to the AI provider means for the learner. Settings, the write block and the
// reading block all say it, so the words are here once.
import type { AiError, AiFailureKind, L1 } from "@/ports/ai-gateway";

export type ProviderProblem = "key-refused" | "provider-fault" | "request-refused";

/** A failure as the screens tell it apart: "http" and "network" become a `ProviderProblem`. */
export type Failure = Exclude<AiFailureKind, "http" | "network"> | ProviderProblem;

/** undefined when the error says no kind, as one that is not from the gateway does not. */
export function failureOf(error: unknown): Failure | undefined {
  const { kind, status } = error as Partial<AiError>;
  if (kind === "network") return "provider-fault";
  if (kind !== "http") return kind;
  if (status === 401 || status === 403) return "key-refused";
  return status !== undefined && status >= 500 ? "provider-fault" : "request-refused";
}

export const PROVIDER_PROBLEMS: Record<ProviderProblem, Record<L1, string>> = {
  "key-refused": {
    en: "The AI provider refused your key. Check the key in Settings.",
    es: "El proveedor de IA ha rechazado tu clave. Revisa la clave en Settings.",
  },
  "provider-fault": {
    en: "The AI provider cannot be reached or has a fault. Check your internet connection (or that your local server is running) and try again later.",
    es: "No se puede contactar con el proveedor de IA, o tiene un fallo. Revisa tu conexión a internet (o que tu servidor local esté en marcha) e inténtalo más tarde.",
  },
  "request-refused": {
    en: "The AI provider refused the request. Try again later. If it keeps happening, check the provider in Settings.",
    es: "El proveedor de IA ha rechazado la petición. Inténtalo más tarde. Si sigue pasando, revisa el proveedor en Settings.",
  },
};

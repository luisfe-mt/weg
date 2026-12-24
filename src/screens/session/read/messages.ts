// Every explanation and message of the reading block. Headings and buttons stay English.
import type { AiFailureKind, L1 } from "@/ports/ai-gateway";

export const TEXT = {
  loading: {
    en: "Getting today's text. This can take a minute, because Weg checks that you know the words.",
    es: "Preparando el texto de hoy. Puede tardar un minuto, porque Weg comprueba que conoces las palabras.",
  },
  none: {
    en: "There is no text for today. You can try again, or finish this block and go on.",
    es: "Hoy no hay ningún texto. Puedes volver a intentarlo o terminar este bloque y seguir.",
  },
  broken: {
    en: "Today's text could not be loaded. You can try again, or finish this block and go on.",
    es: "No se ha podido cargar el texto de hoy. Puedes volver a intentarlo o terminar este bloque y seguir.",
  },
  older: { en: "This is an earlier text, made on", es: "Este es un texto anterior, creado el" },
  howToRead: {
    en: "Choose a word to see its base form: click it, or move to it with Tab and the arrow keys and press Enter. Underlined words may be new to you.",
    es: "Elige una palabra para ver su forma base: haz clic en ella, o llega con Tab y las flechas y pulsa Enter. Las palabras subrayadas pueden ser nuevas para ti.",
  },
  playFailed: {
    en: "The text could not be played. You can still read it.",
    es: "No se ha podido reproducir el texto. Puedes leerlo igualmente.",
  },
  newWord: { en: "This word may be new to you.", es: "Puede que esta palabra sea nueva para ti." },
  noMeaning: {
    en: "This word is not in the vocabulary up to your sublevel, so Weg cannot make a card of it.",
    es: "Esta palabra no está en el vocabulario hasta tu subnivel, así que Weg no puede crear una tarjeta.",
  },
  added: {
    en: "Card saved. It will be among the first new words in your next word session.",
    es: "Tarjeta guardada. Estará entre las primeras palabras nuevas de tu próximo repaso.",
  },
  exists: { en: "You already have a card for this word.", es: "Ya tienes una tarjeta de esta palabra." },
  addFailed: {
    en: "The card could not be saved. You can try again.",
    es: "No se ha podido guardar la tarjeta. Puedes volver a intentarlo.",
  },
  retell: {
    en: "Say in German, in a few sentences, what the text is about. Try it without looking.",
    es: "Cuenta en alemán, en pocas frases, de qué trata el texto. Inténtalo sin mirarlo.",
  },
  saveFailed: {
    en: "Your summary could not be saved. It is still here: try again. If it keeps failing, copy it before you finish.",
    es: "No se ha podido guardar tu resumen. Sigue aquí: vuelve a intentarlo. Si sigue fallando, cópialo antes de terminar.",
  },
  shift: { en: "Hold Shift for a capital.", es: "Mantén pulsada la tecla Mayús para una mayúscula." },
  savedPart: {
    en: "What you had written is saved. What you typed since is not saved yet.",
    es: "Lo que habías escrito está guardado. Lo que has escrito después todavía no.",
  },
  unsaved: {
    en: "Your summary is not saved. If you finish now, it is discarded.",
    es: "Tu resumen no está guardado. Si terminas ahora, se descarta.",
  },
  saved: {
    en: "Your summary is saved. Weg does not check or score it: compare it with the text yourself.",
    es: "Tu resumen está guardado. Weg no lo corrige ni lo puntúa: compáralo tú con el texto.",
  },
} satisfies Record<string, Record<L1, string>>;

/** Why no new text was made, when the AI did not reply. */
const AI_FAILURES: Record<AiFailureKind, Record<L1, string>> = {
  offline: {
    en: "Offline mode is on, so no new text can be made.",
    es: "El modo sin conexión está activado, así que no se puede crear un texto nuevo.",
  },
  "no-key": {
    en: "No key for an AI provider is saved, so no new text can be made.",
    es: "No hay ninguna clave de un proveedor de IA guardada, así que no se puede crear un texto nuevo.",
  },
  network: {
    en: "The AI provider could not be reached. A new text needs a connection.",
    es: "No se ha podido contactar con el proveedor de IA. Para un texto nuevo hace falta conexión.",
  },
  "rate-limited": {
    en: "The AI provider is busy. Try again in a few minutes.",
    es: "El proveedor de IA está ocupado. Vuelve a intentarlo en unos minutos.",
  },
  "budget-exceeded": {
    en: "Today's limit of AI use is reached.",
    es: "Se ha alcanzado el límite de uso de IA de hoy.",
  },
  "role-blocked": {
    en: "No AI model has passed Weg's test for writing texts, so none is made.",
    es: "Ningún modelo de IA ha superado la prueba de Weg para escribir textos, así que no se crea ninguno.",
  },
  "invalid-output": {
    en: "The AI provider did not give a usable answer.",
    es: "El proveedor de IA no ha dado una respuesta válida.",
  },
  http: { en: "The AI provider answered with an error.", es: "El proveedor de IA ha respondido con un error." },
};

/** Why there is no text of today, also when the AI did reply or was not asked. */
export const NO_NEW_TEXT: Record<AiFailureKind | "too-hard" | "stale", Record<L1, string>> = {
  ...AI_FAILURES,
  "too-hard": {
    en: "No new text passed Weg's check: each was too short, too long or had too many words you do not know.",
    es: "Ningún texto nuevo ha pasado la comprobación de Weg: eran demasiado cortos, demasiado largos o tenían demasiadas palabras que no conoces.",
  },
  stale: {
    en: "The text made today no longer has enough words you know.",
    es: "El texto creado hoy ya no tiene suficientes palabras que conozcas.",
  },
};

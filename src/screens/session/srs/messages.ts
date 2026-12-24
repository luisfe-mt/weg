// Every explanation and message of the word block. Headings and buttons stay English.
import type { Explanation } from "@/content/types";
import type { GradeReason } from "@/engine/scheduler";

export const TEXT = {
  loading: { en: "Getting your words.", es: "Preparando tus palabras." },
  loadFailed: {
    en: "Your words could not be loaded. You can try again, or finish this block and go on.",
    es: "No se han podido cargar tus palabras. Puedes volver a intentarlo o terminar este bloque y seguir.",
  },
  oldUnsaved: {
    en: "An answer you gave before is still not saved. You can try again, or go on without it.",
    es: "Una respuesta que diste antes sigue sin guardarse. Puedes volver a intentarlo o seguir sin ella.",
  },
  none: { en: "There are no words to practise now.", es: "Ahora no hay palabras que practicar." },
  timeUp: {
    en: "The time for words is up. The cards you did not see stay for another day.",
    es: "Se ha acabado el tiempo para las palabras. Las tarjetas que no has visto quedan para otro día.",
  },
  produce: {
    en: "Type the German word. For a noun, type the article too, and the plural if it has one.",
    es: "Escribe la palabra en alemán. Si es un sustantivo, escribe también el artículo y el plural, si lo tiene.",
  },
  letters: {
    en: "If you do not know the word, type ? and press Enter. For ä, ö, ü and ß press Alt with a, o, u or s; add Shift for a capital.",
    es: "Si no sabes la palabra, escribe ? y pulsa Enter. Para ä, ö, ü y ß pulsa Alt con a, o, u o s; añade Shift para la mayúscula.",
  },
  recall: {
    en: "What does this word mean? Think first, then press Space.",
    es: "¿Qué significa esta palabra? Piénsalo primero y luego pulsa la barra espaciadora.",
  },
  rate: {
    en: "How well did you know it? Press 1 (not at all), 2 (with difficulty), 3 (well) or 4 (easily).",
    es: "¿Qué tal la sabías? Pulsa 1 (nada), 2 (con dificultad), 3 (bien) o 4 (con facilidad).",
  },
  rated: { en: "Your rating is noted.", es: "Tu valoración está anotada." },
  correct: { en: "That is the word.", es: "Esa es la palabra." },
  wrong: { en: "That is not the word on this card.", es: "Esa no es la palabra de esta tarjeta." },
  shown: {
    en: "Here is the word. Nothing is saved for this card, so it comes back another time.",
    es: "Esta es la palabra. No se guarda nada de esta tarjeta, así que volverá en otra ocasión.",
  },
  saveFailed: {
    en: "Your answer could not be saved. Try again, or go on without it: the card then comes back.",
    es: "No se ha podido guardar tu respuesta. Vuelve a intentarlo o sigue sin guardarla: la tarjeta volverá.",
  },
  playFailed: { en: "The word could not be played.", es: "No se ha podido reproducir la palabra." },
} satisfies Record<string, Explanation>;

/** LuisFe: a right answer is called right, also when the card asks for another word. */
export const otherWord = (typed: string): Explanation => ({
  en: `Correct: “${typed}” is right too. This card asks for another word: type that one.`,
  es: `Correcto: «${typed}» también vale. Pero esta tarjeta pide otra palabra: escribe esa.`,
});

export const REASONS: Record<GradeReason, Explanation> = {
  article: { en: "The article is missing or not right.", es: "Falta el artículo o no es correcto." },
  plural: { en: "The plural is missing or not right.", es: "Falta el plural o no es correcto." },
  typo: { en: "There is a small typing mistake.", es: "Hay una pequeña errata." },
};

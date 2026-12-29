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
    en: "An answer you gave before is still not completely saved. You can try again, or go on and leave it as it is.",
    es: "Una respuesta que diste antes aún no se ha guardado del todo. Puedes volver a intentarlo o seguir y dejarla como está.",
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
  unknown: {
    en: "If you do not know the word, type ? and press Enter.",
    es: "Si no sabes la palabra, escribe ? y pulsa Enter.",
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
  // LuisFe: a right answer is called right, also when the card asks for another word.
  otherRight: { en: "Correct: your word is right too.", es: "Correcto: tu palabra también vale." },
  askAgain: {
    en: "This card asks for another word: type that one.",
    es: "Pero esta tarjeta pide otra palabra: escribe esa.",
  },
  // The card's own adjective in another form (erster): the word itself must not be given away.
  ownForm: {
    en: "Correct: that is a form of this word. Now type the basic form, as in the dictionary.",
    es: "Correcto: es una forma de esta palabra. Ahora escribe la forma básica, la del diccionario.",
  },
  // Instead of REASONS.article, which speaks of a noun.
  adjectiveArticle: {
    en: "Check that the ending fits the article. The basic form is below.",
    es: "Revisa que la terminación concuerde con el artículo. Abajo está la forma básica.",
  },
  correct: { en: "That is the word.", es: "Esa es la palabra." },
  wrong: { en: "That is not the word on this card.", es: "Esa no es la palabra de esta tarjeta." },
  shown: {
    en: "Here is the word. You knew the meaning, so this card is rated Hard. It is due again tomorrow at the latest.",
    es: "Esta es la palabra. Sabías el significado, así que la tarjeta se valora como difícil. Volverá a tocar mañana como muy tarde.",
  },
  saveFailed: {
    en: "Your answer could not be saved. You can try again, or go on without saving it.",
    es: "No se ha podido guardar tu respuesta. Puedes volver a intentarlo o seguir sin guardarla.",
  },
  partlySaved: {
    en: "Your answer is only partly saved. You can try again, or go on without saving the rest.",
    es: "Tu respuesta solo se ha guardado en parte. Puedes volver a intentarlo o seguir sin guardar el resto.",
  },
  saveUnsure: {
    en: "Weg does not know yet whether your answer was saved. Wait a moment and try again: it is not saved twice. If you go on, it may still be saved.",
    es: "Weg todavía no sabe si se ha guardado tu respuesta. Espera un momento y vuelve a intentarlo: no se guarda dos veces. Si sigues, puede que se guarde igualmente.",
  },
  oldUnsure: {
    en: "Weg does not know yet whether an answer you gave before was saved. Wait a moment and try again. If you go on, it may still be saved.",
    es: "Weg todavía no sabe si se ha guardado una respuesta que diste antes. Espera un momento y vuelve a intentarlo. Si sigues, puede que se guarde igualmente.",
  },
  noteUnsure: {
    en: "Your answer is saved. Weg does not know yet whether the note about your mistake was saved. Wait a moment and try again. If you go on, it may still be saved.",
    es: "Tu respuesta está guardada. Weg todavía no sabe si se ha guardado la nota sobre tu error. Espera un momento y vuelve a intentarlo. Si sigues, puede que se guarde igualmente.",
  },
  oldNoteUnsure: {
    en: "An answer you gave before is saved. Weg does not know yet whether the note about the mistake was saved. Wait a moment and try again. If you go on, it may still be saved.",
    es: "Una respuesta que diste antes está guardada. Weg todavía no sabe si se ha guardado la nota sobre el error. Espera un momento y vuelve a intentarlo. Si sigues, puede que se guarde igualmente.",
  },
  clockSetBack: {
    en: "Some words were last answered on a later date than this computer shows. If the date is wrong now, correct it before you go on. If it was wrong before and is right now, just go on: answering those words puts them right.",
    es: "Algunas palabras se respondieron por última vez en una fecha posterior a la que marca este ordenador. Si la fecha está mal ahora, corrígela antes de seguir. Si estuvo mal antes y ahora está bien, sigue sin más: al responder esas palabras se arregla.",
  },
  playFailed: { en: "The word could not be played.", es: "No se ha podido reproducir la palabra." },
} satisfies Record<string, Explanation>;

export const REASONS: Record<GradeReason, Explanation> = {
  // The engine also gives this for a wrong ending after the article (der Geflüchtete), so the
  // message must not say that the article itself is wrong.
  article: {
    en: "Check the article and the ending of the noun. The right form is below.",
    es: "Revisa el artículo y la terminación del sustantivo. Abajo está la forma correcta.",
  },
  plural: { en: "The plural is missing or not right.", es: "Falta el plural o no es correcto." },
  typo: { en: "There is a small typing mistake.", es: "Hay una pequeña errata." },
};

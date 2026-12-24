// Explanations and messages of the write block, in the learner's language. Labels and buttons are
// English, and are written where they are used.
import type { AiFailureKind, L1 } from "@/ports/ai-gateway";

/** Why the Coach gave no answer. "settings": the offline setting could not be read. */
export type CoachFailure = AiFailureKind | "settings" | "failed";

type Words = Record<L1, string>;

export const TEXT = {
  noTask: { en: "There is no writing task today.", es: "Hoy no hay ninguna tarea de escritura." },
  offlineNotice: {
    en: "Offline mode is on. Correction needs a connection, so your text would be saved but not checked.",
    es: "El modo sin conexión está activado. La corrección necesita conexión, así que tu texto se guardaría sin revisar.",
  },
  letters: {
    en: "For ä, ö, ü and ß press Alt with a, o, u or s; add Shift for a capital.",
    es: "Para ä, ö, ü y ß pulsa Alt con a, o, u o s; añade Shift para la mayúscula.",
  },
  timeUp: {
    en: "Time is up. You can still finish your text and submit it.",
    es: "Se ha acabado el tiempo. Puedes terminar tu texto y enviarlo igualmente.",
  },
  empty: { en: "Write something first.", es: "Primero escribe algo." },
  checking: { en: "Checking your text…", es: "Revisando tu texto…" },
  nothingChecked: {
    en: "Your text was not checked, so there may be errors in it.",
    es: "Tu texto no se ha revisado, así que puede tener errores.",
  },
  earlierHints: {
    en: "What you see below is about the text you submitted before.",
    es: "Lo que ves abajo es sobre el texto que enviaste antes.",
  },
  toolMissing: {
    en: "LanguageTool could not check your text, so nothing here is certain.",
    es: "LanguageTool no ha podido revisar tu texto, así que aquí nada es seguro.",
  },
  coachMissing: {
    en: "The Coach did not check your text. Only LanguageTool did.",
    es: "El Coach no ha revisado tu texto. Solo lo ha hecho LanguageTool.",
  },
  noneFound: {
    en: "The Coach and LanguageTool found no errors.",
    es: "El Coach y LanguageTool no han encontrado errores.",
  },
  coachFoundNone: { en: "The Coach found no errors.", es: "El Coach no ha encontrado errores." },
  toolFoundNone: { en: "LanguageTool found no errors.", es: "LanguageTool no ha encontrado errores." },
  hintsFirst: {
    en: "Read the hints and try to correct your text yourself. Then look at the fixes.",
    es: "Lee las pistas e intenta corregir tu texto. Después mira las soluciones.",
  },
  fixesShown: { en: "The fixes are shown below.", es: "Las soluciones están abajo." },
  unsure: {
    en: "“unsure”: the Coach and LanguageTool did not both confirm this. Check it yourself.",
    es: "«unsure» (dudoso): el Coach y LanguageTool no lo han confirmado los dos. Compruébalo tú.",
  },
  leaveOut: { en: "Leave these words out.", es: "Quita estas palabras." },
  noFix: { en: "No fix is suggested.", es: "No se propone ninguna solución." },
  textNotSaved: {
    en: "Your text could not be saved. Copy it before you leave Weg.",
    es: "No se ha podido guardar tu texto. Cópialo antes de salir de Weg.",
  },
  saving: { en: "Saving your text…", es: "Guardando tu texto…" },
  pausedSaving: {
    en: "Your text is not saved yet. Wait a moment before you leave.",
    es: "Tu texto todavía no está guardado. Espera un momento antes de salir.",
  },
  finishAnyway: {
    en: "Your text is not saved. Press “Finish block” again to finish without it.",
    es: "Tu texto no está guardado. Pulsa «Finish block» otra vez para terminar sin él.",
  },
  pausedNotSaved: {
    en: "Your text could not be saved. Press “Resume” and copy it before you leave.",
    es: "No se ha podido guardar tu texto. Pulsa «Resume» y cópialo antes de salir.",
  },
  unchanged: {
    en: "Your text has not changed. Change it, then submit again.",
    es: "Tu texto no ha cambiado. Cámbialo y vuelve a enviarlo.",
  },
  errorsNotSaved: {
    en: "Your mistakes could not be added to your error list.",
    es: "No se han podido añadir tus errores a tu lista de errores.",
  },
} satisfies Record<string, Words>;

/** Said instead of "no errors" when the Coach reported something that cannot be shown. */
export const unplacedRemarks = (n: number): Words =>
  n === 1
    ? {
        en: "One remark from the Coach could not be placed in your text, so it is not shown. There may be an error.",
        es: "No se ha podido situar en tu texto una observación del Coach, así que no se muestra. Puede haber un error.",
      }
    : {
        en: `${n} remarks from the Coach could not be placed in your text, so they are not shown. There may be errors.`,
        es: `No se han podido situar en tu texto ${n} observaciones del Coach, así que no se muestran. Puede haber errores.`,
      };

export const COACH_FAILURES: Record<CoachFailure, Words> = {
  offline: {
    en: "Offline mode is on, so nothing was sent. Correction needs a connection.",
    es: "El modo sin conexión está activado, así que no se ha enviado nada. La corrección necesita conexión.",
  },
  settings: {
    en: "Your settings could not be read, so nothing was sent.",
    es: "No se han podido leer tus ajustes, así que no se ha enviado nada.",
  },
  "no-key": {
    en: "No key is saved for the AI provider. Add it in Settings.",
    es: "No hay ninguna clave guardada para el proveedor de IA. Añádela en Settings.",
  },
  "rate-limited": {
    en: "The AI provider is limiting requests. Wait a minute and try again.",
    es: "El proveedor de IA está limitando las peticiones. Espera un minuto e inténtalo otra vez.",
  },
  http: {
    en: "The AI provider refused the request. Check your key in Settings, or try later.",
    es: "El proveedor de IA ha rechazado la petición. Revisa tu clave en Settings o inténtalo más tarde.",
  },
  network: {
    en: "The AI provider could not be reached. It needs a connection.",
    es: "No se ha podido conectar con el proveedor de IA. Necesita conexión.",
  },
  "role-blocked": {
    en: "This version of Weg has no AI model approved for correction.",
    es: "Esta versión de Weg no tiene ningún modelo de IA aprobado para corregir.",
  },
  "budget-exceeded": {
    en: "Today's limit for AI requests is reached.",
    es: "Se ha alcanzado el límite de hoy para las peticiones de IA.",
  },
  "invalid-output": {
    en: "The AI provider's answer could not be used.",
    es: "La respuesta del proveedor de IA no se ha podido usar.",
  },
  failed: { en: "The Coach could not be used.", es: "No se ha podido usar el Coach." },
};

// Every explanation and message of the gate screen, in both languages. Headings and buttons stay
// English, and the tasks stay German.
import type { L1 } from "@/ports/ai-gateway";

export const TEXT = {
  notConnected: {
    en: "The gate cannot be shown: storage is not connected.",
    es: "No se puede mostrar la prueba: el almacenamiento no está conectado.",
  },
  unreadable: {
    en: "The gate could not be read. Restart Weg.",
    es: "No se ha podido leer la prueba. Reinicia Weg.",
  },
  unsaved: {
    en: "Your last change could not be saved. Do not close Weg; try again.",
    es: "No se ha podido guardar tu último cambio. No cierres Weg; inténtalo otra vez.",
  },
  locked: {
    en: "The gate test is locked. It opens when 90% of the hours of this sublevel are done.",
    es: "La prueba final está cerrada. Se abre cuando hayas hecho el 90% de las horas de este subnivel.",
  },
  about: {
    en: "The tasks come one at a time, each with its own clock. The clock keeps running if you close Weg, and there is no pause. When the time is up, what you have is handed in. There is no second try at a task. The result is a practice score, not a certificate.",
    es: "Las tareas van de una en una, cada una con su reloj. El reloj sigue corriendo si cierras Weg y no hay pausa. Cuando se acaba el tiempo, se entrega lo que haya. Ninguna tarea se puede repetir. El resultado es una puntuación de práctica, no un certificado.",
  },
  finished: {
    en: "All tasks are handed in and saved. Scoring is not in the app yet, so there is no result: nothing is passed or failed. Your practice score comes with a later version.",
    es: "Todas las tareas están entregadas y guardadas. La corrección todavía no está en la aplicación, así que no hay resultado: no has aprobado ni suspendido. Tu puntuación de práctica llegará en una versión posterior.",
  },
  speak: {
    en: "Record what you would say. Every recording counts: you cannot delete one.",
    es: "Graba lo que dirías. Todas las grabaciones cuentan: no se puede borrar ninguna.",
  },
  noMicrophone: {
    en: "Recording did not work. Check that a microphone is connected and that Weg may use it.",
    es: "No se ha podido grabar. Comprueba que hay un micrófono conectado y que Weg puede usarlo.",
  },
  noTranscript: {
    en: "There is no transcript yet. It needs a connection to your AI provider. The recording is saved.",
    es: "Todavía no hay transcripción. Hace falta conexión con tu proveedor de IA. La grabación está guardada.",
  },
  isThatIt: {
    en: "This is what Weg heard. Is it what you said? Without a yes, a person has to check the result.",
    es: "Esto es lo que Weg ha entendido. ¿Es lo que has dicho? Sin un sí, una persona tiene que revisar el resultado.",
  },
  noVoice: {
    en: "This task reads a text aloud, and no German voice is ready. Set one up before you start the task.",
    es: "En esta tarea se lee un texto en voz alta y no hay ninguna voz alemana lista. Prepárala antes de empezar la tarea.",
  },
  micCheck: {
    en: "Recording did not work, so the task has not started and its clock is not running. Check that a microphone is connected and that Weg may use it.",
    es: "No se ha podido grabar, así que la tarea no ha empezado y el reloj no corre. Comprueba que hay un micrófono conectado y que Weg puede usarlo.",
  },
  takeUnsaved: {
    en: "The recording could not be saved. It is still here: save it again before you close Weg.",
    es: "No se ha podido guardar la grabación. Sigue aquí: vuelve a guardarla antes de cerrar Weg.",
  },
  sure: {
    en: "Hand in this task? You cannot come back to it.",
    es: "¿Entregar esta tarea? No podrás volver a ella.",
  },
  empty: {
    en: "There is nothing to hand in yet. An empty task cannot be passed.",
    es: "Todavía no hay nada que entregar. Una tarea vacía no se puede aprobar.",
  },
  again: {
    en: "The microphone or the voice failed, so a task has nothing from you. You can start a new sitting. The answers you saved stay saved.",
    es: "Ha fallado el micrófono o la voz, así que una tarea no tiene nada tuyo. Puedes empezar la prueba de nuevo. Las respuestas guardadas no se borran.",
  },
} satisfies Record<string, Record<L1, string>>;

export function Explain({ id, l1 }: { id: keyof typeof TEXT; l1?: L1 }) {
  // Both languages until the learner has chosen one.
  return (l1 ? [l1] : (["en", "es"] as const)).map((lang) => (
    <p key={lang} lang={lang}>
      {TEXT[id][lang]}
    </p>
  ));
}

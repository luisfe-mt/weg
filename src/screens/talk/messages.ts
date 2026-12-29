import type { L1 } from "@/ports/ai-gateway";
import type { Failure } from "../provider-problem";
import { PROVIDER_PROBLEMS } from "../provider-problem";

type Words = Record<L1, string>;

export const TEXT = {
  pick: { en: "Choose a situation to practise.", es: "Elige una situación para practicar." },
  offline: {
    en: "Offline mode is on, so Talk cannot be used. It needs a connection.",
    es: "El modo sin conexión está activado, así que no se puede usar Talk. Necesita conexión.",
  },
  loadFailed: { en: "Talk could not be loaded.", es: "No se ha podido cargar Talk." },
  how: {
    en: "Hold Space while you speak, or press “Start speaking” and then “Stop”.",
    es: "Mantén pulsada la barra espaciadora mientras hablas, o pulsa «Start speaking» y después «Stop».",
  },
  recording: {
    en: "The microphone is on. Leaving this screen turns it off and throws the recording away.",
    es: "El micrófono está encendido. Si sales de esta pantalla, se apaga y la grabación se descarta.",
  },
  left: {
    en: "You left while recording. The microphone is off and nothing was saved.",
    es: "Has salido mientras grababas. El micrófono está apagado y no se ha guardado nada.",
  },
  ended: {
    en: "The microphone went off by itself (it was disconnected, or the recording reached its maximum length). Check what was heard.",
    es: "El micrófono se ha apagado solo (se desconectó, o la grabación llegó a su duración máxima). Revisa lo que se ha oído.",
  },
  denied: {
    en: "Weg is not allowed to use the microphone. In Windows, open Settings > Privacy & security > Microphone, allow desktop apps to use it, then restart Weg.",
    es: "Weg no tiene permiso para usar el micrófono. En Windows, abre Configuración > Privacidad y seguridad > Micrófono, permite que las aplicaciones de escritorio lo usen y reinicia Weg.",
  },
  noMic: {
    en: "No microphone was found. Connect one and try again.",
    es: "No se ha encontrado ningún micrófono. Conecta uno e inténtalo otra vez.",
  },
  micFailed: { en: "The recording did not work. Try again.", es: "La grabación no ha funcionado. Inténtalo otra vez." },
  transcribing: { en: "Writing down what you said…", es: "Escribiendo lo que has dicho…" },
  empty: {
    en: "The app heard nothing. Say it again, a little louder or closer to the microphone.",
    es: "La aplicación no ha oído nada. Dilo otra vez, un poco más alto o más cerca del micrófono.",
  },
  check: {
    en: "This is what the app heard. It may have heard wrong, so check the text. Send it if it is what you said; if not, say it again. Nothing is corrected until you send it.",
    es: "Esto es lo que ha oído la aplicación. Puede haber oído mal, así que revisa el texto. Envíalo si es lo que has dicho; si no, dilo otra vez. No se corrige nada hasta que lo envíes.",
  },
  replying: { en: "Your partner is answering…", es: "Tu interlocutor está respondiendo…" },
  noVoice: {
    en: "There is no German voice, so read the replies.",
    es: "No hay voz en alemán, así que lee las respuestas.",
  },
  noPlayback: {
    en: "The microphone is on, so nothing can be played now.",
    es: "El micrófono está encendido, así que ahora no se puede reproducir nada.",
  },
  playFailed: { en: "The sound could not be played.", es: "No se ha podido reproducir el sonido." },
  noErrors: {
    en: "The check found nothing to correct in this turn. It does not judge pronunciation.",
    es: "La revisión no ha encontrado nada que corregir en este turno. No evalúa la pronunciación.",
  },
  toolFailed: {
    en: "The grammar checker could not be reached, so these hints are less certain.",
    es: "No se ha podido contactar con el corrector gramatical, así que estas pistas son menos seguras.",
  },
  checking: { en: "Checking…", es: "Revisando…" },
  misheardHint: {
    en: "The checker does not know this word. Either the form is wrong or the app misheard you: compare it with what you said.",
    es: "El corrector no conoce esta palabra. O la forma está mal o la aplicación te ha oído mal: compárala con lo que has dicho.",
  },
  misheardRule: {
    en: "Word form. The app wrote down your speech, so it may have misheard.",
    es: "Forma de la palabra. La aplicación ha escrito lo que has dicho, así que puede haber oído mal.",
  },
  errorsNotSaved: {
    en: "Your mistakes could not be added to your error list.",
    es: "No se han podido añadir tus errores a tu lista de errores.",
  },
  turnNotSaved: {
    en: "This turn could not be saved, so today may not count as a conversation day.",
    es: "No se ha podido guardar este turno, así que puede que hoy no cuente como día de conversación.",
  },
  timeNotSaved: { en: "Your speaking time could not be saved.", es: "No se ha podido guardar tu tiempo de habla." },
  done: {
    en: "The conversation is over. You can open the hints for any of your turns.",
    es: "La conversación ha terminado. Puedes abrir las pistas de cualquiera de tus turnos.",
  },
} satisfies Record<string, Words>;

const FAILED: Words = { en: "It did not work. Try again.", es: "No ha funcionado. Inténtalo otra vez." };

/** Why the transcription or the partner gave no answer. */
export const FAILURES: Record<Failure, Words> = {
  ...PROVIDER_PROBLEMS,
  offline: TEXT.offline,
  "no-key": {
    en: "No key is saved for the AI provider. Add it in Settings.",
    es: "No hay ninguna clave guardada para el proveedor de IA. Añádela en Settings.",
  },
  "rate-limited": {
    en: "The AI provider is limiting requests. Wait a minute and try again.",
    es: "El proveedor de IA está limitando las peticiones. Espera un minuto e inténtalo otra vez.",
  },
  "role-blocked": {
    en: "This version of Weg has no AI model approved for this.",
    es: "Esta versión de Weg no tiene ningún modelo de IA aprobado para esto.",
  },
  "budget-exceeded": {
    en: "Today's limit for AI requests is reached.",
    es: "Se ha alcanzado el límite de hoy para las peticiones de IA.",
  },
  "invalid-output": {
    en: "The AI provider's answer could not be used.",
    es: "La respuesta del proveedor de IA no se ha podido usar.",
  },
};

export const failureText = (failure: Failure | undefined): Words => (failure ? FAILURES[failure] : FAILED);

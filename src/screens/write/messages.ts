// Explanations of the Write screen, in both languages. Headings and buttons are English, and are
// written where they are used.
import type { L1 } from "@/ports/ai-gateway";

export const TEXT = {
  notConnected: {
    en: "Writing practice cannot be shown: storage is not connected.",
    es: "No se puede mostrar la práctica de escritura: el almacenamiento no está conectado.",
  },
  loading: { en: "Loading the writing tasks…", es: "Cargando las tareas de escritura…" },
  unreadable: {
    en: "The writing tasks could not be loaded. Try again, or restart Weg.",
    es: "No se han podido cargar las tareas de escritura. Inténtalo otra vez o reinicia Weg.",
  },
  sublevelUnreadable: {
    en: "Your current sublevel could not be read. Open Placement and choose it again.",
    es: "No se ha podido leer tu subnivel actual. Abre Placement y vuelve a elegirlo.",
  },
  noSublevel: {
    en: "You have not chosen a sublevel yet, so these are the tasks of A2.2. You can choose one in Placement.",
    es: "Todavía no has elegido un subnivel, así que estas son las tareas de A2.2. Puedes elegirlo en Placement.",
  },
  about: {
    en: "Extra practice outside your daily session. A task you write here is not offered again in the session.",
    es: "Práctica extra fuera de tu sesión diaria. Una tarea que escribas aquí no vuelve a salir en la sesión.",
  },
  gate: {
    en: "This is the form of the writing task in the gate, for practice only. The gate's own task stays hidden until the gate. Nothing you write here counts as a gate result.",
    es: "Esta es la forma de la tarea escrita de la prueba final, solo para practicar. La tarea de la prueba sigue oculta hasta la prueba. Nada de lo que escribas aquí cuenta como resultado de la prueba.",
  },
  allDone: {
    en: "You have written every practice task of this sublevel.",
    es: "Has escrito todas las tareas de práctica de este subnivel.",
  },
  timeNotSaved: {
    en: "Your writing time could not be saved right now.",
    es: "Ahora no se ha podido guardar tu tiempo de escritura.",
  },
} satisfies Record<string, Record<L1, string>>;

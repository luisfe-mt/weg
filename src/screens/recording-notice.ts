// What happens to a recording, said before the learner makes one. The full text is in Settings.
import type { L1 } from "@/ports/ai-gateway";

export const RECORDING_SENT: Record<L1, string> = {
  en: "When you are online, the recording is sent to your AI provider, which writes down what you said. The recording stays on this computer too.",
  es: "Cuando hay conexión, la grabación se envía a tu proveedor de IA, que escribe lo que has dicho. La grabación también se queda en este equipo.",
};

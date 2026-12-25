import { Button } from "@/components/ui/button";
import type { L1 } from "@/ports/ai-gateway";
import type { GateRecording } from "@/ports/session";
import { Explain } from "./text";

/** What Weg heard in each take, with the learner's yes or no. Neither makes a transcript "sure". */
export function Transcripts({
  recordings,
  l1,
  onConfirm,
  onTranscribe,
}: {
  recordings: readonly GateRecording[];
  l1?: L1;
  onConfirm(path: string, confirmed: boolean): void;
  onTranscribe(path: string): void;
}) {
  return (
    <ol className="space-y-4">
      {recordings.map(({ path, text, confirmed }, i) => (
        <li key={path} className="space-y-2">
          {text === undefined ? (
            <>
              <Explain id="noTranscript" l1={l1} />
              <Button variant="outline" onClick={() => onTranscribe(path)}>
                Get transcript {i + 1}
              </Button>
            </>
          ) : (
            <>
              <p lang="de" className="text-xl">
                {text || "…"}
              </p>
              <Explain id="isThatIt" l1={l1} />
              <div role="group" aria-label={`Recording ${i + 1}`} className="flex gap-2">
                <Button variant="outline" aria-pressed={confirmed === true} onClick={() => onConfirm(path, true)}>
                  Yes, that is what I said
                </Button>
                <Button variant="outline" aria-pressed={confirmed === false} onClick={() => onConfirm(path, false)}>
                  No
                </Button>
              </div>
            </>
          )}
        </li>
      ))}
    </ol>
  );
}

import type { Correction } from "@/engine/correction";
import type { L1 } from "@/ports/ai-gateway";
import { languageToolSays, TEXT } from "./messages";

interface CorrectionsProps {
  shown: Correction[];
  more: number;
  l1: L1;
  /** Until then no answer is in the page at all, so nothing can read it out or find it. */
  revealed: boolean;
}

/** Every string here is plain text in a React text node. */
export function Corrections({ shown, more, l1, revealed }: CorrectionsProps) {
  return (
    <>
      {shown.some((c) => c.status === "unsure") && <p lang={l1}>{TEXT.unsure[l1]}</p>}
      <ol aria-label="Corrections" className="flex w-full flex-col gap-4">
        {shown.map((correction, i) => (
          <li
            key={i}
            className={`flex flex-col gap-1 border-l-4 pl-3 ${
              correction.status === "unsure" ? "text-muted-foreground" : "border-primary"
            }`}
          >
            {/* In words too: the grey alone would say nothing to some readers. */}
            {correction.status === "unsure" && <p className="font-semibold">unsure</p>}
            <p lang="de" className="text-2xl">
              {correction.wrong}
            </p>
            <p lang={l1} className="text-lg">
              {correction.hint}
            </p>
            {revealed && (
              <>
                {correction.right ? (
                  <p className="text-xl">
                    Fix: <span lang="de">{correction.right}</span>
                  </p>
                ) : (
                  <p lang={l1} className="text-lg">
                    {(correction.right === "" ? TEXT.leaveOut : TEXT.noFix)[l1]}
                  </p>
                )}
                <p lang={l1}>{correction.rule}</p>
                {correction.languageToolSays?.map((other, j) => (
                  <p key={j} lang={l1}>
                    {languageToolSays(l1, other.wrong, other.right)}
                  </p>
                ))}
              </>
            )}
          </li>
        ))}
      </ol>
      {more > 0 && <p>{more} more</p>}
    </>
  );
}

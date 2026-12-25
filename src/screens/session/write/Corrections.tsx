import { placeOf, type Correction } from "@/engine/correction";
import type { L1 } from "@/ports/ai-gateway";
import { TEXT } from "./messages";

/** In words, so that the place can be found without seeing the text marked. */
function Where({ l1, text, offset }: { l1: L1; text: string; offset: number }) {
  const { words, after } = placeOf(text, offset);
  if (words === 0) return <p lang={l1}>{TEXT.atStart[l1]}</p>;
  return (
    <p lang={l1}>
      {l1 === "es" ? `Después de la palabra ${words} de tu texto: «` : `After word ${words} of your text: “`}
      <span lang="de">{after}</span>
      {l1 === "es" ? "»." : "”."}
    </p>
  );
}

/** LanguageTool names one of possibly several corrections, so it is "for example". */
function LanguageToolSays({ l1, wrong, right }: { l1: L1; wrong: string; right: string }) {
  const quoted = (words: string) => (
    <>
      {l1 === "es" ? "«" : "“"}
      <span lang="de">{words}</span>
      {l1 === "es" ? "»" : "”"}
    </>
  );
  const start =
    l1 === "es"
      ? "LanguageTool propone otra cosa, por ejemplo "
      : "LanguageTool suggests something else, for example ";
  return (
    <p lang={l1}>
      {start}
      {right ? (
        <>
          {quoted(right)}
          {l1 === "es" ? " en lugar de " : " instead of "}
        </>
      ) : l1 === "es" ? (
        "quitar "
      ) : (
        "leaving out "
      )}
      {quoted(wrong)}.
    </p>
  );
}

interface CorrectionsProps {
  /** The text that was checked: the corrections count their places in it. */
  text: string;
  shown: Correction[];
  more: number;
  l1: L1;
  /** Until then no answer is in the page at all, so nothing can read it out or find it. */
  revealed: boolean;
}

/** Every string here is plain text in a React text node. */
export function Corrections({ text, shown, more, l1, revealed }: CorrectionsProps) {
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
            <Where l1={l1} text={text} offset={correction.offset} />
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
                  <LanguageToolSays key={j} l1={l1} wrong={other.wrong} right={other.right} />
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

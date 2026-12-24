import type { Explanation } from "@/content/types";
import type { DrillCheck } from "@/engine/drills";
import type { L1 } from "@/ports/ai-gateway";

const COMMA: Explanation = { en: "A comma is missing.", es: "Falta una coma." };
const WRITING: Explanation = {
  en: "Check the capitals and punctuation.",
  es: "Revisa las mayúsculas y la puntuación.",
};

/** Says in words what the engine decided, so nothing depends on colour. */
export function Feedback({ check, l1 }: { check: DrillCheck; l1: L1 }) {
  // A `near` answer carries an error only when a comma is missing.
  const comma = check.verdict === "near" ? check.error : undefined;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xl font-semibold">
        {check.verdict === "correct" && "Correct."}
        {check.verdict === "wrong" && "Not right."}
        {check.verdict === "near" && "Nearly right."}
      </p>
      {check.verdict === "near" && <p lang={l1}>{(comma ? COMMA : WRITING)[l1]}</p>}
      {check.verdict !== "correct" && (
        <p className="text-2xl">
          {/* The sentence that matches what was typed, which may not be the first listed one. */}
          Answer: <span lang="de">{comma ? comma.right : check.preferred}</span>
        </p>
      )}
    </div>
  );
}

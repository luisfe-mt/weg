import { useEffect, useRef } from "react";
import type { GrammarPoint } from "@/content/types";
import type { L1 } from "@/ports/ai-gateway";

/** The teaching part of the block: what the structure is, three examples, the usual mistake. */
export function Explanation({ grammar, l1 }: { grammar: GrammarPoint; l1: L1 }) {
  // A block takes the focus when it mounts. On the title, not on the button below, so that the
  // page does not jump past the explanation.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const mistakes = grammar.typicalErrors.filter((mistake) => mistake.l1.includes(l1));

  return (
    <div className="flex flex-col gap-6">
      <h2 ref={title} tabIndex={-1} className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
        <span lang="de" className="block text-3xl font-semibold">
          {grammar.title.de}
        </span>
        <span lang={l1} className="text-muted-foreground">
          {grammar.title[l1]}
        </span>
      </h2>
      <p lang={l1} className="text-lg">
        {grammar.explanation[l1]}
      </p>
      <section aria-label="Examples">
        <ul className="flex flex-col gap-3">
          {grammar.examples.map((example) => (
            <li key={example.de}>
              <p lang="de" className="text-2xl">
                {example.de}
              </p>
              <p lang={l1} className="text-muted-foreground">
                {example[l1]}
              </p>
            </li>
          ))}
        </ul>
      </section>
      {mistakes.length > 0 && (
        <section aria-label="Typical mistake" className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">Typical mistake</h3>
          {mistakes.map((mistake) => (
            <div key={mistake.wrong}>
              <p className="text-2xl">
                Not: <del lang="de">{mistake.wrong}</del>
              </p>
              <p className="text-2xl">
                But: <span lang="de">{mistake.correct}</span>
              </p>
              <p lang={l1}>{mistake.why[l1]}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

import { Button } from "@/components/ui/button";
import type { GrammarBlockProps } from "./types";

/** Stub until #35. */
export function GrammarBlock({ onDone }: GrammarBlockProps) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground">Not built yet</p>
      <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => onDone("Not built yet")}>
        Finish block
      </Button>
    </div>
  );
}

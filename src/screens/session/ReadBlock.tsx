import { Button } from "@/components/ui/button";
import type { ReadBlockProps } from "./types";

/** Stub until #36. */
export function ReadBlock({ onDone }: ReadBlockProps) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground">Not built yet</p>
      <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => onDone("Not built yet")}>
        Finish block
      </Button>
    </div>
  );
}

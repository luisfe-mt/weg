import { Button } from "@/components/ui/button";
import type { ShadowBlockProps } from "./types";

/** Stub until #37. */
export function ShadowBlock({ onDone }: ShadowBlockProps) {
  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-muted-foreground">Not built yet</p>
      <Button size="lg" className="focus-visible:ring-ring" autoFocus onClick={() => onDone("Not built yet")}>
        Finish block
      </Button>
    </div>
  );
}

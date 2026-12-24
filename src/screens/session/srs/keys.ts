import type { KeyboardEvent } from "react";

/** A held Enter key must not press the button that has just appeared under it. */
export function ignoreRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault();
}

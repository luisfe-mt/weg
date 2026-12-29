// When the next admitted model is asked (ARCHITECTURE section 5). Only a rate limit or an outage
// moves on: a refused key, a bad request or an unusable answer would not be helped by it, and no
// model below a role's bar is ever a fallback (allowed-models.json is the whole list).
import type { AiError } from "../../ports/ai-gateway";

/** The most requests one `complete` sends, the second tries for an unusable answer included. */
export const MAX_CALLS = 4;

export function movesOn(error: Pick<AiError, "kind" | "status">): boolean {
  if (error.kind === "rate-limited" || error.kind === "network") return true;
  return error.kind === "http" && (error.status ?? 0) >= 500;
}

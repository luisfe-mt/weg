// The daily cap (north star P6: 0 EUR on free tiers, under 0.10 EUR a session with a paid key).
// One session a day is assumed, so the cap holds for the learner's local day. What was used is read
// from the call log, so it survives a restart. Transcription has no token count and is not capped.
import type { AiCall, AiCallLog } from "../../ports/ai-call-log";
import type { Clock } from "../../ports/clock";

/** A choice, not a measurement. It is the only cap for a model whose price is not known. */
export const DAILY_TOKEN_LIMIT = 100_000;

/**
 * In US dollars, counted as euros: that overstates the cost while a euro is worth more than a
 * dollar, so no exchange rate has to be kept. Under 0.10 to leave room for transcription.
 */
export const DAILY_COST_LIMIT_USD = 0.09;

/**
 * Groq's list prices for a paid key. The app cannot tell a free key from a paid one, so it always
 * counts as if paid. With another provider these are not the prices: only the token cap then holds.
 */
export const PRICES = {
  source: "https://console.groq.com/docs/models",
  read: "2026-12-25",
  usdPerMillionTokens: {
    "openai/gpt-oss-20b": { input: 0.17, output: 0.36 },
    "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
    "qwen/qwen3.8-27b": { input: 0.8, output: 4 },
  } as Record<string, { input: number; output: number }>,
};

/** For when the provider sends no count. On the high side: German runs at 3 to 4 letters a token. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3);

/** undefined: the price is not known, so the cost cannot be checked. */
export function costUsd(model: string, promptTokens: number, completionTokens: number): number | undefined {
  const price = PRICES.usdPerMillionTokens[model];
  return price && (promptTokens * price.input + completionTokens * price.output) / 1_000_000;
}

type Request = Pick<AiCall, "model" | "promptTokens" | "completionTokens">;

const total = (calls: Request[]) => ({
  tokens: calls.reduce((sum, c) => sum + c.promptTokens + c.completionTokens, 0),
  usd: calls.reduce((sum, c) => sum + (costUsd(c.model, c.promptTokens, c.completionTokens) ?? 0), 0),
});

export function createBudget(callLog: Pick<AiCallLog, "list">, clock: Pick<Clock, "localDay">) {
  // Requests sent and not yet in the log, so that two at the same time cannot both take the rest.
  const open = new Set<Request & { day: string }>();
  return {
    /**
     * Sets aside the most `request` can use. null: that would pass the cap, so do not send it.
     * Otherwise call the result once the real use is in the log.
     */
    reserve: async (at: Date, request: Request): Promise<(() => void) | null> => {
      const day = clock.localDay(at).key;
      // Two days back covers every local day; the clock then says which rows are today's.
      const since = new Date(at.getTime() - 48 * 3600 * 1000).toISOString();
      const logged = (await callLog.list({ since })).filter((c) => clock.localDay(new Date(c.at)).key === day);
      const used = total([...logged, ...[...open].filter((r) => r.day === day), request]);
      if (used.tokens > DAILY_TOKEN_LIMIT || used.usd > DAILY_COST_LIMIT_USD) return null;
      const held = { ...request, day };
      open.add(held);
      return () => void open.delete(held);
    },
  };
}

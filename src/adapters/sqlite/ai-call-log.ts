import { getDb } from "../../lib/db";
import type { AiCall, AiCallLog } from "../../ports/ai-call-log";
import type { GetDb } from "./database";
import { readRow } from "./rows";

const ROLES: Record<AiCall["role"], true> = {
  partner: true,
  coach: true,
  generator: true,
  examiner: true,
  transcribe: true,
};

function toCall(row: unknown): AiCall {
  const r = readRow("ai_calls", row);
  const call: AiCall = {
    at: r.time("at"),
    role: r.oneOf("role", ROLES),
    model: r.text("model"),
    promptVersion: r.values.prompt_version === null ? null : r.text("prompt_version"),
    promptTokens: r.integer("prompt_tokens"),
    completionTokens: r.integer("completion_tokens"),
    latencyMs: r.integer("latency_ms"),
  };
  if (r.values.cost_estimate !== null) call.costEstimate = r.number("cost_estimate");
  return call;
}

export function createAiCallLog(db: GetDb = getDb): AiCallLog {
  return {
    add: async (call) => {
      await (await db()).execute(
        `INSERT INTO ai_calls (at, role, model, prompt_version, prompt_tokens, completion_tokens,
                               latency_ms, cost_estimate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          call.at,
          call.role,
          call.model,
          call.promptVersion,
          call.promptTokens,
          call.completionTokens,
          Math.round(call.latencyMs),
          call.costEstimate ?? null,
        ],
      );
    },
    list: async (filter) => {
      const rows = await (await db()).select<unknown[]>(
        `SELECT at, role, model, prompt_version, prompt_tokens, completion_tokens, latency_ms,
                cost_estimate
           FROM ai_calls WHERE at >= $1 ORDER BY at, id`,
        [filter?.since ?? ""],
      );
      return rows.map(toCall);
    },
  };
}

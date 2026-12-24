// The AI gateway (ADR 0003): callers ask for a role; the model, the prompt and the checks on the
// answer are decided here. No key and no provider address exist on this side: the `openai` client
// hands its request body to the Rust command `ai_request`, which adds both.
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import OpenAI, { APIConnectionError } from "openai";
import type { AiCallLog } from "../../ports/ai-call-log";
import type { AiError, AiFailureKind, AiGateway, Role } from "../../ports/ai-gateway";
import type { SettingsStore } from "../../ports/settings-store";
import allowedModels from "./allowed-models.json";
import { loadPrompt, MAX_TOKENS, messagesFor } from "./prompts";
import { readOutput } from "./schemas";

export class AiGatewayError extends Error implements AiError {
  override name = "AiGatewayError";
  readonly kind: AiFailureKind;
  readonly status?: number;

  constructor(kind: AiFailureKind, message: string = `AI request failed: ${kind}`, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export class RoleBlocked extends AiGatewayError {
  override name = "RoleBlocked";

  constructor(role: Role) {
    super("role-blocked", `No model has passed the evals for the ${role} role`);
  }
}

export class InvalidOutput extends AiGatewayError {
  override name = "InvalidOutput";

  constructor(role: Role) {
    super("invalid-output", `The ${role} model did not give a usable answer`);
  }
}

/** The form of allowed-models.json, written by scripts/allowed-models.mjs. */
export type AllowedModels = Record<
  Role,
  { promptVersion: string; models: Array<{ model: string; params: Record<string, unknown> }> }
>;

// The kinds NetError in src-tauri/src/net.rs can reject with; anything else counts as "network".
const RUST_KINDS: Record<string, AiFailureKind> = {
  no_key: "no-key",
  rate_limited: "rate-limited",
  http: "http",
  network: "network",
  // A reply too big to be an answer. Not asked for again: it would only be downloaded twice.
  too_large: "invalid-output",
};

/** The only way out: `fetch` for the `openai` client that passes the body to Rust. */
function rustFetch(invoke: typeof tauriInvoke) {
  return async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    signal?.throwIfAborted();
    const request = invoke<{ status: number; body: string }>("ai_request", {
      body: String(init?.body),
    }).catch((reason: unknown) => {
      const { kind, status } = (reason ?? {}) as { kind?: unknown; status?: unknown };
      // The model wrote broken JSON and the provider kept it back. That is an unusable answer
      // like any other, so it goes the same way: asked for once more, as the evals did.
      if (kind === "invalid_json") return { status: 200, body: "{}" };
      throw new AiGatewayError(
        RUST_KINDS[String(kind)] ?? "network",
        undefined,
        typeof status === "number" ? status : undefined,
      );
    });
    // A command cannot be cancelled, so an abort only stops the waiting.
    const aborted = new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const reply = await Promise.race([request, aborted]);
    return new Response(reply.body, {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  };
}

const count = (value: unknown) => (typeof value === "number" && value >= 0 ? Math.round(value) : 0);

export function createAiGateway(deps: {
  callLog: AiCallLog;
  /** Read before every send, for offline mode. */
  settings: Pick<SettingsStore, "get">;
  invoke?: typeof tauriInvoke;
  now?: () => Date;
  allowed?: AllowedModels;
}): Pick<AiGateway, "complete"> {
  const { callLog, settings, now = () => new Date() } = deps;
  const allowed: AllowedModels = deps.allowed ?? allowedModels;

  const client = new OpenAI({
    // Both are placeholders the client insists on. Rust ignores them and uses its own.
    apiKey: "none",
    baseURL: "https://ai-gateway.invalid",
    fetch: rustFetch(deps.invoke ?? tauriInvoke),
    // The client would otherwise repeat calls unseen, past the call log and the budget.
    maxRetries: 0,
    // Its debug log holds request and response text.
    logLevel: "off",
    // Its warning is about a key in the page, and there is none.
    dangerouslyAllowBrowser: true,
  });

  return {
    complete: async (role, input, opts) => {
      const signal = opts?.signal;
      const prompt = loadPrompt(role);
      const entry = allowed[role];
      const admitted = entry.promptVersion === prompt.version ? entry.models[0] : undefined;
      if (!admitted) throw new RoleBlocked(role);
      const { model, params } = admitted;
      // What the evals sent: the score holds for these settings only.
      const request = {
        model,
        messages: messagesFor(role, prompt.system, input),
        max_tokens: MAX_TOKENS[role],
        temperature: 0,
        response_format: { type: "json_object" as const },
        ...params,
      };

      // An unusable answer is asked for once more, then reported. It is never returned.
      for (let attempt = 0; attempt < 2; attempt++) {
        // Here, next to the send, so that switching it on also stops the second try. If the
        // setting cannot be read, its error ends the call: when in doubt, nothing is sent.
        if (await settings.get("offlineMode")) {
          throw new AiGatewayError("offline", "Offline mode is on, so nothing was sent");
        }
        signal?.throwIfAborted();
        const at = now();
        const log = async (usage?: OpenAI.CompletionUsage) => {
          try {
            await callLog.add({
              at: at.toISOString(),
              role,
              model,
              promptVersion: prompt.version,
              promptTokens: count(usage?.prompt_tokens),
              completionTokens: count(usage?.completion_tokens),
              latencyMs: Math.max(0, now().getTime() - at.getTime()),
            });
          } catch {
            // The answer is already paid for; a full disk must not throw it away.
            console.warn("The AI call could not be written to the log");
          }
        };

        let completion: OpenAI.ChatCompletion | undefined;
        try {
          completion = await client.chat.completions.create(request, { signal });
        } catch (error) {
          const cause = error instanceof APIConnectionError ? error.cause : undefined;
          const failure = cause instanceof AiGatewayError ? cause : undefined;
          // Without a key or provider nothing was sent, so there is no call to record.
          if (failure?.kind !== "no-key") await log();
          signal?.throwIfAborted();
          if (failure) throw failure;
          if (error instanceof APIConnectionError) throw new AiGatewayError("network");
          // Otherwise a reply arrived that the client could not read.
          continue;
        }
        await log(completion?.usage);
        signal?.throwIfAborted();
        const content = completion?.choices?.[0]?.message?.content;
        const output = typeof content === "string" ? readOutput(role, content, input) : undefined;
        if (output) return { output, model, promptVersion: prompt.version };
      }
      throw new InvalidOutput(role);
    },
  };
}

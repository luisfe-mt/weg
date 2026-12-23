import type {
  AiError,
  AiFailureKind,
  AiGateway,
  Completion,
  Role,
  RoleInputs,
  RoleOutputs,
  Transcript,
} from "../../ports/ai-gateway";
import type { Recording } from "../../ports/speech";

export const aiError = (kind: AiFailureKind): AiError => Object.assign(new Error(`fake AI failure: ${kind}`), { kind });

/** Replies per role, used up in order. An Error in the list is thrown. */
export type Script = { [R in Role]?: Array<RoleOutputs[R] | Error> } & { transcripts?: Array<Transcript | Error> };

export interface ScriptedAiGateway extends AiGateway {
  /** Every call made, in order, so a test can check what was asked. */
  calls: Array<{ role: Role; input: RoleInputs[Role] } | { role: "transcribe"; input: Recording }>;
}

export function createScriptedAiGateway(script: Script = {}): ScriptedAiGateway {
  const calls: ScriptedAiGateway["calls"] = [];
  const queues = new Map<string, unknown[]>(Object.entries(script).map(([role, replies]) => [role, [...replies]]));

  function next(queue: string): unknown {
    const reply = queues.get(queue)?.shift();
    // A test that asks for more than it scripted is wrong; say so rather than return nothing.
    if (reply === undefined) throw new Error(`no scripted reply left for ${queue}`);
    if (reply instanceof Error) throw reply;
    return structuredClone(reply);
  }

  return {
    calls,
    async complete<R extends Role>(
      role: R,
      input: RoleInputs[R],
      opts?: { signal?: AbortSignal },
    ): Promise<Completion<R>> {
      // An aborted call is not made, so it uses up no scripted reply.
      opts?.signal?.throwIfAborted();
      calls.push({ role, input: structuredClone(input) });
      return { output: next(role) as RoleOutputs[R], model: "fake-model", promptVersion: "0.0.0" };
    },
    async transcribe(recording) {
      calls.push({ role: "transcribe", input: recording });
      return next("transcripts") as Transcript;
    },
  };
}

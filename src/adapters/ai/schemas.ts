// What each role must answer. A reply is untrusted text: it is parsed, checked field by field, and
// rebuilt from the checked fields only, with every string through sanitizeAiText. Plain checks,
// because ajv cannot compile under our CSP.
import { sanitizeAiText } from "../../lib/sanitize";
import type { CoachOutput, Role, RoleInputs, RoleOutputs } from "../../ports/ai-gateway";

/** At most this many corrections (north star section 7). The Coach was scored on the first three. */
const MAX_COACH_ERRORS = 3;

type Tag = CoachOutput["errors"][number]["tag"];
const TAGS: Record<Tag, true> = {
  case: true,
  gender: true,
  "word-order": true,
  "verb-form": true,
  spelling: true,
  lexical: true,
  punctuation: true,
};

const invalid = () => new Error("invalid reply");

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw invalid();
  return value;
}

function string(value: unknown): string {
  if (typeof value !== "string") throw invalid();
  return sanitizeAiText(value);
}

/** A string that still says something once it is clean. */
function filled(value: unknown): string {
  const clean = string(value);
  if (!clean.trim()) throw invalid();
  return clean;
}

const readers: {
  [R in Role]: (reply: Record<string, unknown>, input: RoleInputs[R]) => RoleOutputs[R];
} = {
  partner: (reply) => ({ say: filled(reply.say) }),
  coach: (reply) => ({
    errors: list(reply.errors)
      .slice(0, MAX_COACH_ERRORS)
      .map((item) => {
        const error = record(item);
        const tag = string(error.tag);
        if (!Object.hasOwn(TAGS, tag)) throw invalid();
        return {
          wrong: filled(error.wrong),
          // Empty when the fix is to leave the words out.
          right: string(error.right),
          tag: tag as Tag,
          hint: filled(error.hint),
          rule: filled(error.rule),
        };
      }),
  }),
  generator: (reply) => ({ title: filled(reply.title), text: filled(reply.text) }),
  examiner: (reply, { rubric }) => {
    const scored = list(reply.criteria).map(record);
    const bands = new Set(rubric.bands.map((b) => b.band));
    const confidence = reply.confidence;
    // Anything else must not read as "high": a gate is never passed on a guess.
    if (confidence !== "high" && confidence !== "low") throw invalid();
    return {
      // Exactly one score for every criterion of the rubric, in rubric order.
      criteria: rubric.criteria.map(({ id }) => {
        const [score, second] = scored.filter((s) => s.id === id);
        if (!score || second || typeof score.band !== "number" || !bands.has(score.band)) throw invalid();
        return { id: sanitizeAiText(id), band: score.band, reason: filled(score.reason) };
      }),
      confidence,
      lowConfidenceReason: string(reply.lowConfidenceReason ?? ""),
    };
  },
};

/** The role's answer read from the model's text, or undefined if it is not a valid one. */
export function readOutput<R extends Role>(
  role: R,
  content: string,
  input: RoleInputs[R],
): RoleOutputs[R] | undefined {
  // The first "{" to the last "}", as evals/lib/client.ts reads a reply.
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return readers[role](record(JSON.parse(content.slice(start, end + 1))), input);
  } catch {
    return undefined;
  }
}

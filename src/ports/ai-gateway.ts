// Field names follow the `input` and `output` front matter of prompts/*.md. A change there is a
// change here. Every output string has already passed sanitizeAiText in the adapter.
import type { ErrorTag } from "./error-log";
import type { Recording } from "./speech";

export type Role = "partner" | "coach" | "generator" | "examiner";

/** A learner's first language, and so the language of explanations. */
export type L1 = "en" | "es";

/** The scenario card, then the conversation so far (the adapter sends it as chat turns). */
export interface PartnerInput {
  card: {
    sublevel: string;
    register: "du" | "Sie";
    partnerRole: string;
    learnerRole: string;
    situation: string;
    partnerFacts: string[];
    targetGrammar: string[];
    maxWordsPerTurn: number;
    /** A list, or a sentence saying there are too many to list. */
    knownWords: string[] | string;
  };
  history: Array<{ speaker: "partner" | "learner"; text: string }>;
}

export interface PartnerOutput {
  say: string;
}

export interface CoachInput {
  level: "A1" | "A2" | "B1" | "B2" | "C1";
  sublevel: string;
  l1: L1;
  lang: L1;
  text: string;
}

export interface CoachOutput {
  errors: Array<{ wrong: string; right: string; tag: Exclude<ErrorTag, "style">; hint: string; rule: string }>;
}

export interface GeneratorInput {
  sublevel: string;
  textType: string;
  theme: string;
  grammar: Array<{ id: string; title: string }>;
  words: number;
  allowedWordsAre: string;
  allowedWords: string[];
  // Both set, or neither: a repair of a draft that used unknown words.
  draft?: string;
  replaceWords?: string[];
}

export interface GeneratorOutput {
  title: string;
  text: string;
}

export interface ExaminerInput {
  sublevel: string;
  skill: "writing" | "speaking";
  task: {
    format: string;
    instructions: string;
    wordCount?: { min: number; max?: number };
    /** The role-play situation of a speaking task; evals/roles/examiner.ts sends it too. */
    scenario?: string;
  };
  rubric: {
    bands: Array<{ band: number; label: string; passing: boolean }>;
    criteria: Array<{ id: string; weight: number; descriptors: Array<{ band: number; descriptor: string }> }>;
  };
  response: string;
}

export interface ExaminerOutput {
  criteria: Array<{ id: string; band: number; reason: string }>;
  confidence: "high" | "low";
  lowConfidenceReason: string;
}

export interface RoleInputs {
  partner: PartnerInput;
  coach: CoachInput;
  generator: GeneratorInput;
  examiner: ExaminerInput;
}

export interface RoleOutputs {
  partner: PartnerOutput;
  coach: CoachOutput;
  generator: GeneratorOutput;
  examiner: ExaminerOutput;
}

/** A validated reply, with what produced it: stored texts and gate results record both. */
export interface Completion<R extends Role> {
  output: RoleOutputs[R];
  model: string;
  promptVersion: string;
}

/**
 * How far a transcript can be trusted (src/engine/transcript-confidence.ts). "unknown": the
 * provider did not say. Only "sure" may be judged by a gate.
 */
export type TranscriptConfidence = "sure" | "unsure" | "unknown";

/** What Whisper says about one stretch of the sound. All finite numbers. */
export interface SegmentStats {
  avgLogprob: number;
  noSpeechProb: number;
  compressionRatio: number;
}

export interface Transcript {
  text: string;
  /** Absent means "unknown". */
  confidence?: TranscriptConfidence;
}

export type AiFailureKind =
  | "role-blocked" // no model passes the evals for this role; no call was made
  | "invalid-output" // still invalid after one retry
  | "budget-exceeded" // the daily token cap is reached; no call was made
  | "offline" // offline mode is on; no call was made
  | "no-key"
  | "rate-limited"
  | "http"
  | "network";

/** What a rejected gateway call throws. */
export interface AiError extends Error {
  kind: AiFailureKind;
  /**
   * The provider's HTTP status, set with kind "http": 401 or 403 means the key was refused, 500
   * or more that the provider has a fault of its own.
   */
  status?: number;
}

export interface AiGateway {
  complete<R extends Role>(role: R, input: RoleInputs[R], opts?: { signal?: AbortSignal }): Promise<Completion<R>>;
  /** Takes a saved recording, not audio bytes: the Rust core reads the file and adds the key. */
  transcribe(recording: Recording, opts: { language: "de" }): Promise<Transcript>;
}

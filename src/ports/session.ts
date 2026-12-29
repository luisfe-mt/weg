import type { AiFailureKind, TranscriptConfidence } from "./ai-gateway";
import type { IsoTime } from "./clock";
import type { ErrorTag } from "./error-log";

/** The five blocks of a daily session, in this order (north star §6, modules 1 to 5). */
export type BlockKind = "srs" | "grammar" | "input" | "speak" | "write";

export interface Block {
  kind: BlockKind;
  minutes: number;
  done: boolean;
}

export interface SessionPlan {
  /** Local day key. A plan is for one day only. */
  day: string;
  sublevelId: string;
  /** 1 for the first lesson of the sublevel. */
  lessonIndex: number;
  themeId: string;
  /** Present when the plan has a write block. */
  writeTaskId?: string;
  blocks: Block[];
}

/** Enough to resume a session that was closed part way. */
export interface SessionProgress {
  day: string;
  /** Progress counts only for the sublevel it was made in. */
  sublevelId: string;
  blockIndex: number;
  /** Time already spent in that block. */
  secondsDone: number;
  /** Lines of the text read in this session, so that the same ones are shadowed after reopening. */
  shadowLines?: string[];
  /** The closing line of each finished block, by block index, for "Session done". */
  summaries?: Record<string, string>;
}

export interface BlockSummary {
  kind: BlockKind;
  /** The one line shown when the block ends, such as "14 reviews, 2 lapses". */
  line: string;
  seconds: number;
}

/**
 * A visit to a block that is still open, saved as it goes: closing the window runs no code, so its
 * time is booked from this on the next start.
 */
export interface OpenVisit {
  kind: BlockKind;
  sublevelId: string;
  stretches: { from: IsoTime; to: IsoTime }[];
  plannedMinutes: number;
  /** So far the block has done nothing but say that it needs a connection. */
  needsConnection: boolean;
}

/** Why the Coach gave no answer. "settings": the offline setting could not be read. */
export type CoachFailure =
  | Exclude<AiFailureKind, "http" | "network">
  | "key-refused"
  | "provider-fault"
  | "request-refused"
  | "settings"
  | "failed";

/** A correction as it is on screen; the engine's `Correction`. */
export interface ShownCorrection {
  offset: number;
  length: number;
  wrong: string;
  tag: Exclude<ErrorTag, "style"> | "grammar";
  status: "sure" | "unsure";
  hint: string;
  right?: string;
  rule: string;
  languageToolSays?: { wrong: string; right: string }[];
}

/** The writing block as the learner last saw it, so that it comes back after closing the app. */
export interface WritingState {
  day: string;
  sublevelId: string;
  taskId: string;
  /** When it was last changed. */
  at: IsoTime;
  draft: string;
  submitted?: string;
  /** Changed texts that got feedback: the second uses up the resubmit. */
  checks: number;
  revealed: boolean;
  /** The mistakes of this task are in the error log already. */
  logged: boolean;
  /** Each mistake in the error log, by tag and words, so that no later check adds it again. */
  loggedMistakes?: string[];
  /** The last feedback, about `text`. */
  feedback?: {
    text: string;
    shown: ShownCorrection[];
    more: number;
    unplaced: number;
    coachFailure?: CoachFailure;
    toolFailed: boolean;
  };
}

/** One take of a speaking task. Takes are only added: the gate allows no second try. */
export interface GateRecording {
  path: string;
  /** Absent until the recogniser has answered. */
  text?: string;
  confidence?: TranscriptConfidence;
  /** The learner's word on whether the transcript is what they said; absent while not asked. */
  confirmed?: boolean;
}

export interface GateTaskRun {
  /** The task's clock runs from here, whether or not the app is open. */
  startedAt: IsoTime;
  handedInAt?: IsoTime;
  /** The writing answer. */
  text?: string;
  /** Reading and listening: the answer per item id. */
  keyed?: Record<string, string>;
  /** How often the listening text was played. */
  plays?: number;
  recordings?: GateRecording[];
  /** The last time the task was seen running, so that a clock set back shows. */
  seenAt?: IsoTime;
  /** The microphone or the voice failed. */
  technicalFailure?: boolean;
}

/** A sitting of a gate as far as it has got, so that it survives closing the app. */
export interface GateRun {
  sublevelId: string;
  gateId: string;
  /** By task id; only tasks that were started. */
  tasks: Record<string, GateTaskRun>;
}

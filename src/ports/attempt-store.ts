import type { IsoTime } from "./clock";
import type { ErrorTag } from "./error-log";

export type AttemptKind = "writing" | "speaking" | "retell";

/** One correction as the learner saw it. All strings are already sanitised. */
export interface AttemptCorrection {
  wrong: string;
  right: string;
  hint: string;
  rule: string;
  /** Absent when only LanguageTool found it: it has no tags of ours. */
  tag?: ErrorTag;
  /** false is shown grey as "unsure". */
  sure: boolean;
}

/** Something the learner wrote or said: one submitted text, one typed retell or one spoken turn. */
export interface Attempt {
  id: string;
  at: IsoTime;
  sublevelId: string;
  kind: AttemptKind;
  /** The write task, talk scenario or reading text it answers. */
  taskId: string;
  /** The typed text, or the transcript of a spoken answer. */
  response: string;
  /** Path of the recording under the app data folder. Audio itself is never stored here. */
  audioPath?: string;
  /** null: no feedback (none asked for, or no checker reachable). An empty list: nothing wrong. */
  feedback: { corrections: AttemptCorrection[]; moreCount: number } | null;
}

/** Attempts are only added: a resubmitted text is a new attempt. */
export interface AttemptStore {
  /** The store assigns the id. */
  save(attempt: Omit<Attempt, "id">): Promise<Attempt>;
  /** Oldest first; everything when no filter is given. */
  list(filter?: { sublevelId?: string; kind?: AttemptKind }): Promise<Attempt[]>;
}

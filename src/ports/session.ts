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
}

export interface BlockSummary {
  kind: BlockKind;
  /** The one line shown when the block ends, such as "14 reviews, 2 lapses". */
  line: string;
  seconds: number;
}

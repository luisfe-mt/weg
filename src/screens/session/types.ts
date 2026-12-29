import type { GrammarPoint, Sublevel } from "@/content/types";
import type { AiGateway, L1 } from "@/ports/ai-gateway";
import type { AttemptStore } from "@/ports/attempt-store";
import type { CardStore } from "@/ports/card-store";
import type { Clock } from "@/ports/clock";
import type { DataExport } from "@/ports/data-export";
import type { ErrorLog } from "@/ports/error-log";
import type { GateStore } from "@/ports/gate-store";
import type { GrammarCheck } from "@/ports/grammar-check";
import type { KnownLemmas } from "@/ports/known-lemmas";
import type { LedgerStore } from "@/ports/ledger-store";
import type { LemmaSource } from "@/ports/lemma-source";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import type { ProviderSettings } from "@/ports/provider-settings";
import type { ReviewLog } from "@/ports/review-log";
import type { Block, BlockKind, SessionPlan, SessionProgress } from "@/ports/session";
import type { SettingsStore } from "@/ports/settings-store";
import type { Speech } from "@/ports/speech";
import type { TextStore } from "@/ports/text-store";

/**
 * Everything a screen may use, always through a port. They arrive as props, not from a global,
 * so a test renders a screen or block with the fakes in src/test/fakes.
 */
export interface Services {
  clock: Clock;
  settings: SettingsStore;
  cards: CardStore;
  reviews: ReviewLog;
  ledger: LedgerStore;
  errors: ErrorLog;
  texts: TextStore;
  attempts: AttemptStore;
  gates: GateStore;
  dataExport: DataExport;
  known: KnownLemmas;
  lemmas: LemmaSource;
  pronunciations: PronunciationSource;
  ai: AiGateway;
  provider: ProviderSettings;
  grammarCheck: GrammarCheck;
  /** The tables with stored entries that could not be read and were left out. */
  damaged?(): string[];
  speech: Speech;
}

/** The name of each block, on Today and as the heading of the block. */
export const BLOCK_TITLES: Record<BlockKind, string> = {
  srs: "Words",
  grammar: "Grammar",
  input: "Reading",
  speak: "Speaking",
  write: "Writing",
};

/** What is taught today. Built before the session starts. */
export interface Lesson {
  plan: SessionPlan;
  sublevel: Sublevel;
  /** The plan does not pick the grammar point. None once every point of the sublevel is taught. */
  grammar?: GrammarPoint;
  /** Points already introduced, for interleaved drills. */
  earlierGrammar: GrammarPoint[];
  /** Makes today's drill set the same if the session is reopened. */
  seed: number;
  l1: L1;
  /** Empty until the read block has today's text, unless saved from an earlier run today. */
  shadowLines: string[];
  /** Where an earlier run stopped, if the session is being reopened. */
  progress?: SessionProgress;
}

/**
 * What every block gets. A block must take the focus when it mounts, so the learner can go on
 * by keyboard.
 */
export interface BlockProps {
  /** This block of the plan, with its minutes. */
  block: Block;
  plan: SessionPlan;
  sublevel: Sublevel;
  /** Language of explanations; practice stays in German. */
  l1: L1;
  services: Services;
  /**
   * The block stays mounted, hidden, while the session is paused. Stop timers and audio, and
   * ignore window-level keys. A block that uses Esc itself calls preventDefault on it.
   */
  paused: boolean;
  /** Says that the block is waiting on a question before its work, so that no time on task counts. */
  onHold?(held: boolean): void;
  /** Time already spent in this block before it mounted, so its timer does not start again. */
  secondsDone: number;
  /**
   * Ends the block. `line` is its one-line summary, such as "14 reviews, 2 lapses". Never call it
   * while paused. It is a new function on every render, so do not make it an effect dependency.
   */
  onDone(line: string): void;
}

export interface GrammarBlockProps extends BlockProps {
  grammar?: GrammarPoint;
  earlierGrammar: GrammarPoint[];
  seed: number;
}

export interface ReadBlockProps extends BlockProps {
  grammar: GrammarPoint;
  /** Hands the lines to shadow to the session, which passes them to the next block. */
  onShadowLines(lines: string[]): void;
}

export interface ShadowBlockProps extends BlockProps {
  /** Of today's text, or else examples from the lesson. Empty only when there is neither. */
  lines: string[];
  /** The lines are examples from the lesson, not from a reading text. */
  fromExamples?: boolean;
}

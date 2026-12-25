// How far a transcript can be trusted: a gate must never judge a guess (CLAUDE.md, "Never").
import type { SegmentStats, TranscriptConfidence } from "../ports/ai-gateway";

/**
 * The thresholds OpenAI's own Whisper uses by default to distrust what it decoded
 * (`logprob_threshold`, `no_speech_threshold`, `compression_ratio_threshold` of `transcribe`):
 * https://github.com/openai/whisper/blob/main/whisper/transcribe.py
 * They are not tuned for learners' German, and nobody has measured them on it.
 */
export const WHISPER_LIMITS = {
  /** Lower: the model had little faith in the words it chose. */
  minAvgLogprob: -1.0,
  /** Higher: the model thinks there may have been no speech at all. */
  maxNoSpeechProb: 0.6,
  /** Higher: the text repeats itself, as made-up text often does. */
  maxCompressionRatio: 2.4,
} as const;

/**
 * One doubtful segment makes the whole transcript unsure. This is stricter than Whisper, which
 * takes a segment for silence only when both its speech and its word limit are crossed.
 */
export function transcriptConfidence(segments: readonly SegmentStats[] | null): TranscriptConfidence {
  if (!segments?.length) return "unknown";
  const doubtful = segments.some(
    (s) =>
      s.avgLogprob < WHISPER_LIMITS.minAvgLogprob ||
      s.noSpeechProb > WHISPER_LIMITS.maxNoSpeechProb ||
      s.compressionRatio > WHISPER_LIMITS.maxCompressionRatio,
  );
  return doubtful ? "unsure" : "sure";
}

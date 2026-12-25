import { describe, expect, it } from "vitest";
import { transcriptConfidence, WHISPER_LIMITS } from "./transcript-confidence";

const atTheLimits = { avgLogprob: -1.0, noSpeechProb: 0.6, compressionRatio: 2.4 };
const clear = { avgLogprob: -0.2, noSpeechProb: 0.01, compressionRatio: 1.3 };

describe("transcriptConfidence", () => {
  it("uses Whisper's defaults", () => {
    expect(WHISPER_LIMITS).toEqual({ minAvgLogprob: -1, maxNoSpeechProb: 0.6, maxCompressionRatio: 2.4 });
  });

  it("is unknown without segments", () => {
    expect(transcriptConfidence(null)).toBe("unknown");
    expect(transcriptConfidence([])).toBe("unknown");
  });

  it("is sure up to and at the limits", () => {
    expect(transcriptConfidence([clear, atTheLimits])).toBe("sure");
  });

  it.each([{ avgLogprob: -1.01 }, { noSpeechProb: 0.61 }, { compressionRatio: 2.41 }])(
    "is unsure when one segment has %j",
    (worse) => {
      expect(transcriptConfidence([clear, { ...atTheLimits, ...worse }, clear])).toBe("unsure");
    },
  );
});

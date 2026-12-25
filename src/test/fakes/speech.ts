import type { AudioClip, Recording, Speech, VoiceStatus } from "../../ports/speech";

export interface FakeSpeech extends Speech {
  /** What was played, in order. */
  played: Array<AudioClip | Recording>;
}

/** Silent speech. The clip path carries the text and speed, so a test can see what was spoken. */
export function createFakeSpeech(initial: VoiceStatus = { state: "ready" }): FakeSpeech {
  let status = initial;
  let recordings = 0;
  const played: FakeSpeech["played"] = [];
  return {
    played,
    status: async () => status,
    download: async (onProgress) => {
      onProgress?.(1);
      status = { state: "ready" };
    },
    synthesize: async (text, speed = 1) => {
      if (status.state !== "ready") throw new Error(`fake voice is ${status.state}`);
      return { path: `tts/${speed}/${text}` };
    },
    play: async (clip, opts) => {
      if (!opts?.signal?.aborted) played.push(clip);
    },
    record: async (kind) => {
      let end = () => {};
      const ended = new Promise<void>((resolve) => (end = resolve));
      return {
        stop: async () => {
          end();
          return { path: `recordings/${kind}-${++recordings}.webm` };
        },
        cancel: () => end(),
        ended,
      };
    },
  };
}

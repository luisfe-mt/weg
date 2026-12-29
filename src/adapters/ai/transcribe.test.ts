import { describe, expect, it, vi } from "vitest";
import type { AiCall } from "../../ports/ai-call-log";
import { transcriptConfidence } from "../../engine/transcript-confidence";
import { createTranscriber } from "./transcribe";

const RECORDING = { path: "recordings/2026-12-25/a.webm" };

function setUp(reply: () => Promise<unknown>, offline: () => Promise<boolean> = async () => false) {
  const invoke = vi.fn(reply);
  const calls: AiCall[] = [];
  let time = Date.parse("2026-12-25T10:00:00.000Z");
  const transcriber = createTranscriber({
    invoke: invoke as never,
    settings: { get: offline as never },
    callLog: { add: async (call) => void calls.push(call), list: async () => calls },
    now: () => new Date((time += 500)),
    rate: transcriptConfidence,
  });
  const hear = () => transcriber.transcribe(RECORDING, { language: "de" });
  return { hear, invoke, calls };
}

const answers = (text: unknown, segments: unknown = null) => async () => ({ text, segments });
const CLEAR = { avgLogprob: -0.2, noSpeechProb: 0.01, compressionRatio: 1.3 };

describe("transcribe", () => {
  it("sends only the path to Rust, cleans the text and logs the call", async () => {
    const { hear, invoke, calls } = setUp(answers("Ich\u202E bin\u0000 hier."));

    await expect(hear()).resolves.toEqual({ text: "Ich bin hier.", confidence: "unknown" });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("transcribe", { path: RECORDING.path, plain: false });
    expect(calls).toEqual([
      {
        at: "2026-12-25T10:00:00.500Z",
        role: "transcribe",
        model: "whisper-large-v3-turbo",
        promptVersion: null,
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: 500,
      },
    ]);
  });

  it("sends nothing in offline mode, or when the setting cannot be read", async () => {
    const on = setUp(answers(""), async () => true);
    await expect(on.hear()).rejects.toMatchObject({ kind: "offline" });
    const unreadable = setUp(answers(""), () => Promise.reject(new Error("unreadable")));
    await expect(unreadable.hear()).rejects.toThrow("unreadable");

    expect(on.invoke).not.toHaveBeenCalled();
    expect(unreadable.invoke).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: "no_key" }, { kind: "no-key" }, 0],
    [{ kind: "rate_limited" }, { kind: "rate-limited" }, 1],
    [{ kind: "http", status: 401 }, { kind: "http", status: 401 }, 1],
    [{ kind: "network" }, { kind: "network" }, 1],
    [{ kind: "too_large" }, { kind: "invalid-output" }, 1],
    ["something else", { kind: "network" }, 1],
  ])("maps the failure %j", async (reason, expected, logged) => {
    const { hear, calls } = setUp(() => Promise.reject(reason));

    await expect(hear()).rejects.toMatchObject(expected);
    expect(calls).toHaveLength(logged);
  });

  it.each(["bad_recording", "too_long"])("does not blame the provider for %s", async (kind) => {
    const { hear, calls } = setUp(() => Promise.reject({ kind }));

    const error = await hear().catch((e: unknown) => e);
    expect(error).toMatchObject({ message: `The recording could not be sent: ${kind}` });
    expect(error).not.toHaveProperty("kind");
    expect(calls).toHaveLength(0);
  });

  it("keeps the whole transcript of a long recording", async () => {
    const text = "a".repeat(100_000);
    const { hear } = setUp(answers(text));

    await expect(hear()).resolves.toMatchObject({ text });
  });

  it.each([
    [[CLEAR], "sure"],
    [[CLEAR, { ...CLEAR, avgLogprob: -2 }], "unsure"],
    [null, "unknown"],
    [[CLEAR, { avgLogprob: -0.2 }], "unknown"],
    [[{ ...CLEAR, noSpeechProb: "0" }], "unknown"],
  ])("says how sure the recogniser was of %j", async (segments, confidence) => {
    const { hear } = setUp(answers("Hallo", segments));

    await expect(hear()).resolves.toEqual({ text: "Hallo", confidence });
  });

  it.each(["", "   \n ", "\u200B\u0000\u202E", "...", " - ? "])("is not sure of the empty transcript %j", async (said) => {
    const { hear } = setUp(answers(said, [CLEAR]));

    await expect(hear()).resolves.toMatchObject({ confidence: "unknown" });
  });

  it.each([400, 422])("asks once more for the text alone after a %d", async (status) => {
    let call = 0;
    const { hear, invoke, calls } = setUp(async () => {
      if (call++ === 0) throw { kind: "http", status };
      return { text: "Hallo", segments: null };
    });

    await expect(hear()).resolves.toEqual({ text: "Hallo", confidence: "unknown" });
    expect(invoke.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      { path: RECORDING.path, plain: false },
      { path: RECORDING.path, plain: true },
    ]);
    expect(calls).toHaveLength(2);
  });

  it.each([401, 429, 500])("does not ask again after a %d", async (status) => {
    const { hear, invoke } = setUp(() => Promise.reject({ kind: "http", status }));

    await expect(hear()).rejects.toMatchObject({ status });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("does not send the second request when offline mode was switched on meanwhile", async () => {
    let reads = 0;
    const { hear, invoke } = setUp(
      () => Promise.reject({ kind: "http", status: 400 }),
      async () => reads++ > 0,
    );

    await expect(hear()).rejects.toMatchObject({ kind: "offline" });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, { text: 7 }])("refuses the answer %j", async (reply) => {
    const { hear } = setUp(async () => reply);

    await expect(hear()).rejects.toMatchObject({ kind: "invalid-output" });
  });

  it("maps a reply without text from Rust", async () => {
    const { hear } = setUp(() => Promise.reject({ kind: "no_text" }));

    await expect(hear()).rejects.toMatchObject({ kind: "invalid-output" });
  });
});

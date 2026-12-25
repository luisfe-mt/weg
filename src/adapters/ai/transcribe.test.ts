import { describe, expect, it, vi } from "vitest";
import type { AiCall } from "../../ports/ai-call-log";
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
  });
  const hear = () => transcriber.transcribe(RECORDING, { language: "de" });
  return { hear, invoke, calls };
}

const answers = (body: string) => async () => ({ status: 200, body });

describe("transcribe", () => {
  it("sends only the path to Rust, cleans the text and logs the call", async () => {
    const { hear, invoke, calls } = setUp(answers(JSON.stringify({ text: "Ich\u202E bin\u0000 hier." })));

    await expect(hear()).resolves.toEqual({ text: "Ich bin hier." });
    expect(invoke).toHaveBeenCalledExactlyOnceWith("transcribe", { path: RECORDING.path });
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
    const on = setUp(answers("{}"), async () => true);
    await expect(on.hear()).rejects.toMatchObject({ kind: "offline" });
    const unreadable = setUp(answers("{}"), () => Promise.reject(new Error("unreadable")));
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
    const { hear } = setUp(answers(JSON.stringify({ text })));

    await expect(hear()).resolves.toEqual({ text });
  });

  it.each(["not json", "null", "{}", '{"text":7}'])("refuses the answer %s", async (body) => {
    const { hear } = setUp(answers(body));

    await expect(hear()).rejects.toMatchObject({ kind: "invalid-output" });
  });
});

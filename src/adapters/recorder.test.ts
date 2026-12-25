import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecorder } from "./recorder";

/** Gives its sound when stopped, as the real one does. */
class FakeRecorder {
  static last: FakeRecorder;
  static refuse = false;
  state = "inactive";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    _stream: unknown,
    readonly options: MediaRecorderOptions,
  ) {
    FakeRecorder.last = this;
  }
  timeslice?: number;
  start(timeslice?: number) {
    if (FakeRecorder.refuse) throw new Error("cannot record");
    this.timeslice = timeslice;
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
      this.onstop?.();
    });
  }
}

const release = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: release }] }));

beforeEach(() => {
  release.mockClear();
  getUserMedia.mockClear();
  FakeRecorder.refuse = false;
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
});
afterEach(() => vi.unstubAllGlobals());

const PATH = "recordings/2026-12-25/a.webm";

describe("recorder", () => {
  it("records between start and stop and hands the bytes to Rust once", async () => {
    const invoke = vi.fn(async () => PATH);
    const recording = await createRecorder(invoke as never).record("talk");

    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(FakeRecorder.last.state).toBe("recording");
    expect(FakeRecorder.last.options.mimeType).toBe("audio/webm");
    expect(invoke).not.toHaveBeenCalled();

    const [first, second] = await Promise.all([recording.stop(), recording.stop()]);
    expect(first).toEqual({ path: PATH });
    expect(second).toEqual(first);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("save_recording", new Uint8Array([1, 2, 3]), {
      headers: { kind: "talk" },
    });
    expect(release).toHaveBeenCalled();
  });

  it("still saves when the recorder stopped by itself", async () => {
    const invoke = vi.fn(async () => PATH);
    const recording = await createRecorder(invoke as never).record("shadow");
    FakeRecorder.last.stop();

    await expect(recording.stop()).resolves.toEqual({ path: PATH });
  });

  it("keeps the sound when saving fails, so that stop can try again", async () => {
    const invoke = vi.fn().mockRejectedValueOnce({ kind: "failed" }).mockResolvedValue(PATH);
    const recording = await createRecorder(invoke as never).record("talk");

    await expect(recording.stop()).rejects.toThrow("Recording failed: failed");
    await expect(recording.stop()).resolves.toEqual({ path: PATH });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1]).toEqual(invoke.mock.calls[0]);
  });

  it("stops by itself before the file is too big to save", async () => {
    const invoke = vi.fn(async () => PATH);
    await createRecorder(invoke as never).record("talk");
    const recorder = FakeRecorder.last;
    expect(recorder.timeslice).toBe(1000);
    const piece = (size: number) => recorder.ondataavailable?.({ data: { size } as Blob });

    piece(9 * 1024 * 1024);
    expect(recorder.state).toBe("recording");
    piece(512 * 1024);
    expect(recorder.state).toBe("inactive");
  });

  it("switches the microphone off when recording cannot start", async () => {
    FakeRecorder.refuse = true;

    await expect(createRecorder(vi.fn() as never).record("talk")).rejects.toThrow("cannot record");
    expect(release).toHaveBeenCalled();
  });

  it("saves nothing and switches the microphone off when cancelled", async () => {
    const invoke = vi.fn(async () => PATH);
    const recording = await createRecorder(invoke as never).record("talk");
    recording.cancel();

    expect(release).toHaveBeenCalled();
    expect(FakeRecorder.last.state).toBe("inactive");
    await expect(recording.stop()).rejects.toThrow("cancelled");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("tells when the recorder stopped by itself", async () => {
    const recording = await createRecorder(vi.fn() as never).record("talk");
    FakeRecorder.last.stop();

    await expect(recording.ended).resolves.toBeUndefined();
  });

  it("keeps the sound of a saved recording for replaying", async () => {
    const recorder = createRecorder(vi.fn(async () => PATH) as never);
    const recording = await recorder.record("talk");
    expect(recorder.sound(PATH)).toBeUndefined();
    await recording.stop();

    expect(recorder.sound(PATH)?.size).toBe(3);
  });

  it("forgets the oldest sound past about 16 MB", async () => {
    let saved = 0;
    const recorder = createRecorder(vi.fn(async () => `take-${++saved}`) as never);
    for (let i = 0; i < 2; i++) {
      const recording = await recorder.record("talk");
      FakeRecorder.last.ondataavailable?.({ data: new Blob([new Uint8Array(9 * 1024 * 1024)]) });
      await recording.stop();
    }

    expect(recorder.sound("take-1")).toBeUndefined();
    expect(recorder.sound("take-2")).toBeDefined();
  });

  it("says why Rust did not save", async () => {
    const invoke = vi.fn(() => Promise.reject({ kind: "too_long" }));
    const recording = await createRecorder(invoke as never).record("gate");

    await expect(recording.stop()).rejects.toThrow("Recording failed: too_long");
  });
});

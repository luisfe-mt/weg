// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { createServices } from "./services";

afterEach(() => vi.useRealTimers());

const ATTEMPT = {
  at: "2026-01-15T09:00:00.000Z",
  sublevelId: "A2.2",
  kind: "writing" as const,
  taskId: "t",
  response: "Hallo",
  feedback: null,
};

/** The real stores on a database whose writes wait until `release` is called. */
async function slowServices() {
  const real = await createTestDb().db();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const db = { ...real, execute: async (sql: string, params?: unknown[]) => (await held, real.execute(sql, params)) };
  return { services: createServices({ db: async () => db }), release };
}

describe("speech of the composed services", () => {
  it("hands a saved recording to Rust to be transcribed", async () => {
    const db = await createTestDb().db();
    const invoke = vi.fn(async () => ({ text: "Hallo", segments: null }));
    const services = createServices({ db: async () => db, invoke: invoke as never });

    await expect(services.ai.transcribe({ path: "a.webm" }, { language: "de" })).resolves.toEqual({ text: "Hallo", confidence: "unknown" });
    expect(invoke).toHaveBeenCalledWith("transcribe", { path: "a.webm", plain: false });
  });
});

describe("recording and replay of the composed services", () => {
  it("records, saves through Rust and plays the take again", async () => {
    class Recorder {
      state = "recording";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() {}
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["sound"]) });
        this.onstop?.();
      }
    }
    const played: string[] = [];
    class Player {
      onended?: () => void;
      constructor(readonly src: string) {}
      pause() {}
      async play() {
        played.push(this.src);
        queueMicrotask(() => this.onended?.());
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("Audio", Player);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const invoke = vi.fn(async () => "take.webm");
    const { speech } = createServices({ invoke: invoke as never });

    const recording = await speech.record("talk");
    const take = await recording.stop();
    await speech.play(take);

    expect(invoke).toHaveBeenCalledWith("save_recording", expect.anything(), { headers: { kind: "talk" } });
    expect(played).toEqual(["blob:take"]);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

describe("attempts of the composed services", () => {
  it("lists a save that was still on its way", async () => {
    const { services, release } = await slowServices();
    void services.attempts.save(ATTEMPT);
    const listed = services.attempts.list();
    setTimeout(release, 20);
    expect(await listed).toHaveLength(1);
  });

  it("waits no longer than 5 seconds, and only once, for a save that hangs", async () => {
    vi.useFakeTimers();
    const { services } = await slowServices();
    void services.attempts.save(ATTEMPT);
    let listed = false;
    void services.attempts.list().then(() => (listed = true));
    await vi.advanceTimersByTimeAsync(4999);
    expect(listed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(listed).toBe(true);
    await expect(services.attempts.list()).resolves.toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWindowsSpeech } from "./speech-tts";

/** An <audio> element that plays until the test ends it. */
class FakeAudio {
  static all: FakeAudio[] = [];
  static refuse = false;
  playing = false;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly src: string) {
    FakeAudio.all.push(this);
  }
  play() {
    if (FakeAudio.refuse) return Promise.reject(new Error("not allowed"));
    this.playing = true;
    return Promise.resolve();
  }
  pause() {
    this.playing = false;
  }
}

const blobs: Blob[] = [];
const revoked: string[] = [];

beforeEach(() => {
  FakeAudio.all = [];
  FakeAudio.refuse = false;
  blobs.length = 0;
  revoked.length = 0;
  vi.stubGlobal("Audio", FakeAudio);
  URL.createObjectURL = (blob) => `blob:${blobs.push(blob as Blob)}`;
  URL.revokeObjectURL = (url) => void revoked.push(url);
});
afterEach(() => vi.unstubAllGlobals());

function setUp(reply: (command: string) => Promise<unknown> = async () => new ArrayBuffer(4)) {
  const invoke = vi.fn(reply);
  return { invoke, speech: createWindowsSpeech(invoke as never) };
}

describe("Windows speech adapter", () => {
  it("reports ready", async () => {
    const { invoke, speech } = setUp(async () => "ready");
    await expect(speech.status()).resolves.toEqual({ state: "ready" });
    expect(invoke).toHaveBeenCalledWith("voice_status");
  });

  it("explains in English and Spanish how to add a missing German voice", async () => {
    const status = await setUp(async () => "no_voice").speech.status();
    expect(status).toEqual({
      state: "no-voice",
      help: {
        en: expect.stringContaining("Settings > Time & language > Speech"),
        es: expect.stringContaining("Configuración > Hora e idioma > Voz"),
      },
    });
  });

  it("is unavailable when the speech service fails or answers nonsense", async () => {
    const failing = setUp(() => Promise.reject({ kind: "failed" }));
    await expect(failing.speech.status()).resolves.toEqual({ state: "unavailable" });
    await expect(setUp(async () => "maybe").speech.status()).resolves.toEqual({ state: "unavailable" });
  });

  it("has nothing to download", async () => {
    await expect(setUp().speech.download()).rejects.toThrow("nothing to download");
  });

  it("asks Rust for the text at the speed, 1 if none is given, and plays the WAV", async () => {
    const { invoke, speech } = setUp();
    await speech.synthesize("Hallo");
    const playing = speech.play(await speech.synthesize("<b>Hallo</b>", 0.8));
    expect(invoke.mock.calls).toEqual([
      ["synthesize_speech", { text: "Hallo", speed: 1 }],
      ["synthesize_speech", { text: "<b>Hallo</b>", speed: 0.8 }],
    ]);
    expect(blobs.map((b) => [b.type, b.size])).toEqual([["audio/wav", 4]]);
    expect(FakeAudio.all[0]).toMatchObject({ src: "blob:1", playing: true });
    FakeAudio.all[0]?.onended?.();
    await playing;
    expect(revoked).toEqual(["blob:1"]);
  });

  it("turns a refusal or a reply that is not sound into an Error", async () => {
    const refused = setUp(() => Promise.reject({ kind: "no_voice" }));
    await expect(refused.speech.synthesize("Hallo")).rejects.toThrow("Speech failed: no_voice");
    await expect(setUp(() => Promise.reject("odd")).speech.synthesize("Hallo")).rejects.toThrow("unknown");
    await expect(setUp(async () => "text").speech.synthesize("Hallo")).rejects.toThrow("no sound");
  });

  it("stops at once when aborted", async () => {
    const { speech } = setUp();
    const stop = new AbortController();
    const playing = speech.play(await speech.synthesize("Hallo"), { signal: stop.signal });
    stop.abort();
    expect(FakeAudio.all[0]?.playing).toBe(false);
    await playing;
    expect(revoked).toEqual(["blob:1"]);
  });

  it("stays silent when already aborted", async () => {
    const { speech } = setUp();
    await speech.play(await speech.synthesize("Hallo"), { signal: AbortSignal.abort() });
    expect(FakeAudio.all).toEqual([]);
  });

  it("stops the first sound when a second one starts", async () => {
    const { speech } = setUp();
    const first = speech.play(await speech.synthesize("Eins"));
    const second = speech.play(await speech.synthesize("Zwei"));
    expect(FakeAudio.all.map((a) => a.playing)).toEqual([false, true]);
    await first;
    FakeAudio.all[1]?.onended?.();
    await second;
  });

  it("reports sound that cannot be played", async () => {
    const { speech } = setUp();
    const clip = await speech.synthesize("Hallo");
    const broken = speech.play(clip);
    FakeAudio.all[0]?.onerror?.();
    await expect(broken).rejects.toThrow("could not be played");
    FakeAudio.refuse = true;
    await expect(speech.play(clip)).rejects.toThrow("not allowed");
    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });

  it("keeps only the last 20 sounds, and knows no other path", async () => {
    const { speech } = setUp();
    const clips = [];
    for (let i = 0; i < 21; i++) clips.push(await speech.synthesize(`Satz ${i}`));
    await expect(speech.play(clips[0]!)).rejects.toThrow("no longer");
    await expect(speech.play({ path: "recordings/1.webm" })).rejects.toThrow("no longer");
    const kept = speech.play(clips[1]!);
    FakeAudio.all[0]?.onended?.();
    await kept;
  });
});

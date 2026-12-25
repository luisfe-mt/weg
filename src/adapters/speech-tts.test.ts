import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWindowsSpeech } from "./speech-tts";

/** An <audio> element that plays until the test ends it. */
class FakeAudio {
  static all: FakeAudio[] = [];
  static refuse = false;
  playing = false;
  private interrupt = () => {};
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly src: string) {
    FakeAudio.all.push(this);
  }
  play() {
    if (FakeAudio.refuse) return Promise.reject(new Error("not allowed"));
    this.playing = true;
    // As in a browser: a pause before the sound has started rejects `play()`.
    return new Promise<void>((resolve, reject) => {
      this.interrupt = () => reject(new Error("AbortError"));
      queueMicrotask(resolve);
    });
  }
  pause() {
    this.playing = false;
    this.interrupt();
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

  it("replays one of the learner's recordings", async () => {
    const take = new Blob([new Uint8Array(3)], { type: "audio/webm" });
    const speech = createWindowsSpeech(vi.fn() as never, (path) => (path === "a.webm" ? take : undefined));
    const playing = speech.play({ path: "a.webm" });
    expect(blobs).toEqual([take]);
    FakeAudio.all[0]?.onended?.();
    await playing;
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

  it("leaves a newer sound playing when a cancelled request arrives late", async () => {
    const { speech } = setUp();
    const newer = await speech.synthesize("Neu");
    const playing = speech.play(newer);
    const cancelled = { signal: AbortSignal.abort() };
    await speech.play(await speech.synthesize("Alt"), cancelled);
    // Not even looked up: nothing about it may fail or start.
    await speech.play({ path: "speech:99" }, cancelled);
    expect(FakeAudio.all.map((a) => a.playing)).toEqual([true]);
    expect(blobs).toHaveLength(1);
    FakeAudio.all[0]?.onended?.();
    await playing;
  });

  it("leaves the sound playing when asked for one it no longer has", async () => {
    const { speech } = setUp();
    const playing = speech.play(await speech.synthesize("Hallo"));
    await expect(speech.play({ path: "speech:99" })).rejects.toThrow("no longer");
    expect(FakeAudio.all[0]?.playing).toBe(true);
    FakeAudio.all[0]?.onended?.();
    await playing;
  });

  it("plays the newest wanted sound, and only it, whatever the order of events", async () => {
    const events = ["playB", "abortA", "abortB", "endA", "endB", "playCancelled", "playUnknown"] as const;
    const orders = (left: readonly string[]): string[][] =>
      left.length === 0 ? [[]] : left.flatMap((e) => orders(left.filter((o) => o !== e)).map((rest) => [e, ...rest]));
    const { speech } = setUp();
    const clipA = await speech.synthesize("A");
    const clipB = await speech.synthesize("B");

    for (const order of orders(events)) {
      FakeAudio.all = [];
      revoked.length = 0;
      const abortA = new AbortController();
      const abortB = new AbortController();
      const plays = [speech.play(clipA, { signal: abortA.signal })];
      // What should be heard: 0 is A, 1 is B.
      let heard: number | undefined = 0;
      for (const event of order) {
        if (event === "playB") {
          if (!abortB.signal.aborted) heard = 1;
          plays.push(speech.play(clipB, { signal: abortB.signal }));
        } else if (event === "abortA" || event === "abortB") {
          (event === "abortA" ? abortA : abortB).abort();
          if (heard === (event === "abortA" ? 0 : 1)) heard = undefined;
        } else if (event === "endA" || event === "endB") {
          const index = event === "endA" ? 0 : 1;
          const audio = FakeAudio.all[index];
          if (audio) audio.playing = false;
          // Also for a sound already stopped: its event may still be on the way.
          audio?.onended?.();
          if (heard === index) heard = undefined;
        } else if (event === "playCancelled") {
          await speech.play(clipA, { signal: AbortSignal.abort() });
        } else {
          await expect(speech.play({ path: "speech:99" })).rejects.toThrow("no longer");
        }
        const playing = FakeAudio.all.flatMap((a, i) => (a.playing ? [i] : []));
        expect(playing, order.join()).toEqual(heard === undefined ? [] : [heard]);
      }
      if (heard !== undefined) FakeAudio.all[heard]?.onended?.();
      await Promise.all(plays);
      expect(revoked, order.join()).toHaveLength(FakeAudio.all.length);
    }
  }, 60_000);

  it("keeps at most 32 MB of sound, dropping the oldest", async () => {
    const half = 8 * 1024 * 1024;
    const sizes = [half, half, 2 * half, 1];
    const { speech } = setUp(async () => new ArrayBuffer(sizes.shift()!));
    const first = await speech.synthesize("eins");
    const second = await speech.synthesize("zwei");
    const third = await speech.synthesize("drei");
    // Exactly 32 MB: all three are kept.
    const kept = speech.play(first);
    FakeAudio.all[0]?.onended?.();
    await kept;
    await speech.synthesize("vier");
    await expect(speech.play(first)).rejects.toThrow("no longer");
    for (const clip of [second, third]) {
      const playing = speech.play(clip);
      FakeAudio.all.at(-1)?.onended?.();
      await playing;
    }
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

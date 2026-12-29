// One smoke test per fake.
import { describe, expect, it } from "vitest";
import type { Card } from "../../ports/card-store";
import type { StoredText } from "../../ports/text-store";
import { aiError, createScriptedAiGateway } from "./ai-gateway";
import { createFixedClock } from "./clock";
import { createFakeGrammarCheck } from "./grammar-check";
import { createFakeProviderSettings } from "./provider-settings";
import { createFakeSpeech } from "./speech";
import * as stores from "./stores";

const at = "2026-01-15T09:00:00.000Z";
const later = "2026-01-16T09:00:00.000Z";

const card: Card = {
  itemId: "v-haus",
  direction: "production",
  lemma: "Haus",
  state: "new",
  due: at,
  stability: 0,
  difficulty: 0,
  scheduledDays: 0,
  learningSteps: 0,
  reps: 0,
  lapses: 0,
  lastReview: null,
  suspended: false,
};

const text: Omit<StoredText, "id"> = {
  sublevelId: "A2.2",
  themeId: "bank",
  grammarPointId: "g-subordinate-weil",
  title: "Titel",
  text: "Ich bin hier.",
  coverage: 1,
  model: "m",
  promptVersion: "1.0.0",
  createdAt: at,
};

describe("fakes", () => {
  it("fixed clock: moves only when told and uses its own offset", () => {
    const clock = createFixedClock("2026-01-15T22:30:00.000Z", 60);
    expect(clock.localDay()).toEqual({ key: "2026-01-15", utcOffsetMinutes: 60 });
    clock.advance(30 * 60_000);
    expect(clock.now().toISOString()).toBe("2026-01-15T23:00:00.000Z");
    expect(clock.localDay().key).toBe("2026-01-16");
    expect(clock.localDay(new Date(at)).key).toBe("2026-01-15");
  });

  it("card store: saves, replaces, lists due and keeps its own copy", async () => {
    const store = stores.createCardStore();
    const mine = { ...card };
    await store.save([mine, { ...card, direction: "recognition", due: later }]);
    mine.reps = 9;
    expect(await store.get("v-haus", "production")).toEqual(card);
    expect(await store.all()).toHaveLength(2);
    expect(await store.due(at, "9999-01-01T00:00:00.000Z")).toHaveLength(1);
    await store.save([{ ...card, suspended: true }]);
    expect(await store.due(at, "9999-01-01T00:00:00.000Z")).toHaveLength(0);
    expect(await store.all()).toHaveLength(2);
  });

  it("review log: keeps a newer card state, as the database does, and logs the answer all the same", async () => {
    const cards = stores.createCardStore();
    const log = stores.createReviewLog(cards);
    const answer = {
      itemId: "v-haus",
      direction: "production",
      rating: "good",
      at,
      day: "2026-01-15",
      answeredBy: "self",
      previousState: "review",
    } as const;
    const stored = { ...card, reps: 3, lastReview: later };
    await cards.save([stored]);
    // Fewer answers, and as many answers with an earlier last one.
    await log.appendWithCard({ ...stored, reps: 2 }, answer);
    await log.appendWithCard({ ...stored, lastReview: at, due: later }, answer);
    expect(await cards.get("v-haus", "production")).toEqual(stored);
    expect(await log.list()).toHaveLength(2);

    await log.appendWithCard({ ...stored, reps: 4, lastReview: at }, answer);
    expect((await cards.get("v-haus", "production"))?.reps).toBe(4);
  });

  it("review log: lists oldest first from a time", async () => {
    const cards = stores.createCardStore();
    const log = stores.createReviewLog(cards);
    const review = {
      itemId: "v-haus",
      direction: "production",
      rating: "good",
      day: "2026-01-15",
      answeredBy: "typed",
      previousState: "new",
    } as const;
    await expect(log.append({ ...review, at })).rejects.toThrow("no card");
    await cards.save([card]);
    await log.append({ ...review, at: later });
    await log.append({ ...review, at });
    expect((await log.list()).map((r) => r.at)).toEqual([at, later]);
    expect(await log.list({ since: later })).toHaveLength(1);
  });

  it("ledger store: filters by sublevel", async () => {
    const store = stores.createLedgerStore();
    await store.append({ startedAt: at, seconds: 60, sublevelId: "A2.2", skill: "srs" });
    await store.append({ startedAt: at, seconds: 60, sublevelId: "B1.1", skill: "srs" });
    expect(await store.list({ sublevelId: "A2.2" })).toHaveLength(1);
    expect(await store.list()).toHaveLength(2);
  });

  it("error log: adds and lists", async () => {
    const log = stores.createErrorLog();
    await log.add([{ at, source: "drill", sublevelId: "A2.2", tags: ["case"], wrong: "den", right: "dem" }]);
    expect(await log.list()).toHaveLength(1);
    expect(await log.list({ since: later })).toHaveLength(0);
  });

  it("text store: assigns ids and lists newest first", async () => {
    const store = stores.createTextStore();
    const first = await store.save(text);
    const second = await store.save({ ...text, createdAt: later });
    expect(first.id).not.toBe(second.id);
    expect(await store.list({ sublevelId: "A2.2" })).toEqual([second, first]);
    expect(await store.list({ sublevelId: "B1.1" })).toEqual([]);
  });

  it("attempt store: assigns ids and filters", async () => {
    const store = stores.createAttemptStore();
    const attempt = { at, sublevelId: "A2.2", taskId: "wt-1", response: "Ich bin hier.", feedback: null };
    const written = await store.save({ ...attempt, kind: "writing" });
    const spoken = await store.save({ ...attempt, kind: "speaking", audioPath: "recordings/talk-1.webm" });
    expect(written.id).not.toBe(spoken.id);
    expect(await store.list()).toEqual([written, spoken]);
    expect(await store.list({ sublevelId: "A2.2", kind: "speaking" })).toEqual([spoken]);
    expect(await store.list({ sublevelId: "B1.1" })).toEqual([]);
  });

  it("known lemmas and lemma source", async () => {
    const known = stores.createKnownLemmas(["sein"]);
    await known.add(["Haus", "sein"]);
    expect([...(await known.all())]).toEqual(["sein", "Haus"]);
    const tables = await stores.createLemmaSource().load();
    expect(tables.forms.size).toBe(0);
  });

  it("settings store: undefined until set", async () => {
    const store = stores.createSettingsStore({ dailyMinutes: 75 });
    expect(await store.get("currentSublevelId")).toBeUndefined();
    await store.set("currentSublevelId", "A2.2");
    expect(await store.get("currentSublevelId")).toBe("A2.2");
    expect(await store.get("dailyMinutes")).toBe(75);
  });

  it("AI call log: adds and lists", async () => {
    const log = stores.createAiCallLog();
    await log.add({ at, role: "coach", model: "m", promptVersion: "1.1.0", promptTokens: 1, completionTokens: 2, latencyMs: 3 });
    expect(await log.list()).toHaveLength(1);
  });

  it("scripted AI gateway: replies in order, throws scripted errors and records calls", async () => {
    const gateway = createScriptedAiGateway({
      generator: [{ title: "T", text: "Eins." }, aiError("network")],
      transcripts: [{ text: "Hallo" }],
    });
    const input = {
      sublevel: "A2.2",
      textType: "email",
      theme: "bank",
      grammar: [],
      words: 50,
      allowedWordsAre: "all",
      allowedWords: [],
    };
    await expect(gateway.complete("generator", input)).resolves.toMatchObject({ output: { text: "Eins." } });
    await expect(gateway.complete("generator", input)).rejects.toMatchObject({ kind: "network" });
    await expect(gateway.complete("generator", input)).rejects.toThrow("no scripted reply");
    await expect(gateway.transcribe({ path: "r.webm" }, { language: "de" })).resolves.toEqual({ text: "Hallo" });
    expect(gateway.calls.map((c) => c.role)).toEqual(["generator", "generator", "generator", "transcribe"]);
    await expect(gateway.complete("generator", input, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(gateway.calls).toHaveLength(4);
  });

  it("speech: needs a download before it speaks, then plays and records", async () => {
    const speech = createFakeSpeech({ state: "needs-download", sizeMb: 60 });
    await expect(speech.synthesize("Hallo")).rejects.toThrow();
    await speech.download();
    await speech.play(await speech.synthesize("Hallo", 0.8));
    await speech.play({ path: "skipped" }, { signal: AbortSignal.abort() });
    expect(speech.played).toEqual([{ path: "tts/0.8/Hallo" }]);
    const session = await speech.record("shadow");
    await expect(session.stop()).resolves.toEqual({ path: "recordings/shadow-1.webm" });
  });

  it("provider settings: remembers the provider and whether it has a key", async () => {
    const provider = createFakeProviderSettings();
    await expect(provider.getProvider()).resolves.toBeUndefined();
    await provider.setProvider("https://example.org/v1");
    await expect(provider.getProvider()).resolves.toBe("https://example.org/v1");
    await provider.saveKey("https://example.org/v1", "k");
    await expect(provider.hasKey("https://example.org/v1")).resolves.toBe(true);
    await provider.deleteKey("https://example.org/v1");
    await expect(provider.hasKey("https://example.org/v1")).resolves.toBe(false);
  });

  it("grammar check: returns matches or fails as scripted", async () => {
    await expect(createFakeGrammarCheck().check("Hallo")).resolves.toEqual([]);
    await expect(createFakeGrammarCheck(new Error("offline")).check("Hallo")).rejects.toThrow("offline");
  });
});

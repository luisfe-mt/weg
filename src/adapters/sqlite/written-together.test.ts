// @vitest-environment node
// Migration 0003: an answered card with its review, one booking for a visit, and the short read
// of the review log. All against the real tables.
/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Card } from "../../ports/card-store";
import type { Review } from "../../ports/review-log";
import { createFixedClock } from "../../test/fakes/clock";
import { createCardStore as createFakeCards, createReviewLog as createFakeReviews } from "../../test/fakes/stores";
import { createCardStore } from "./card-store";
import { createLedgerStore } from "./ledger-store";
import { createReviewLog } from "./review-log";
import { createTestDb } from "./test-db";

const AT = "2026-01-15T09:00:00.000Z";
const card = (itemId: string, over: Partial<Card> = {}): Card => ({
  itemId,
  direction: "production",
  lemma: "Haus",
  state: "review",
  due: AT,
  stability: 2.5,
  difficulty: 5,
  scheduledDays: 3,
  learningSteps: 0,
  reps: 2,
  lapses: 0,
  lastReview: null,
  suspended: false,
  ...over,
});
const review = (itemId: string, over: Partial<Review> = {}): Review => ({
  itemId,
  direction: "production",
  rating: "good",
  at: AT,
  day: "2026-01-15",
  answeredBy: "typed",
  previousState: "review",
  ...over,
});

describe("appendWithCard", () => {
  it("writes the card as given and its review", async () => {
    const t = createTestDb();
    const cards = createCardStore(t.db);
    const reviews = createReviewLog(t.db);
    await reviews.appendWithCard(card("a"), review("a", { previousState: "new" }));
    const changed = card("a", { reps: 3, suspended: true, lastReview: AT });
    await reviews.appendWithCard(changed, review("a"));
    expect(await cards.all()).toEqual([changed]);
    expect(await reviews.list()).toHaveLength(2);
  });

  it.each([
    ["the review", card("a", { reps: 9 }), review("a", { rating: "superb" as Review["rating"] })],
    ["the card", card("a", { state: "lost" as Card["state"] }), review("a")],
  ])("writes neither when %s is refused", async (_name, next, answer) => {
    const t = createTestDb();
    const cards = createCardStore(t.db);
    const reviews = createReviewLog(t.db);
    await cards.save([card("a")]);
    await expect(reviews.appendWithCard(next, answer)).rejects.toThrow();
    expect(await cards.all()).toEqual([card("a")]);
    expect(await reviews.list()).toEqual([]);
  });
});

describe("list({ introducedOn })", () => {
  // a: first answered today. b: first answered earlier, its other card today. c: earlier only.
  const answers = [
    review("a", { previousState: "new" }),
    review("a"),
    review("b", { previousState: "new", day: "2026-01-10", at: "2026-01-10T09:00:00.000Z" }),
    review("b", { previousState: "new" }),
    review("c", { previousState: "new", day: "2026-01-10", at: "2026-01-10T09:00:00.000Z" }),
    review("c"),
  ];

  it.each([
    ["the database", () => createTestDb().db],
    ["the fake", undefined],
  ])("gives the first answers of the items that had one that day, from %s", async (_name, db) => {
    const open = db?.();
    const cards = open ? createCardStore(open) : createFakeCards();
    const reviews = open ? createReviewLog(open) : createFakeReviews(cards);
    await cards.save(["a", "b", "c"].map((id) => card(id)));
    for (const answer of answers) await reviews.append(answer);
    const listed = await reviews.list({ introducedOn: "2026-01-15" });
    expect(listed.map((r) => `${r.itemId} ${r.day}`)).toEqual(["b 2026-01-10", "a 2026-01-15", "b 2026-01-15"]);
  });
});

describe("the ledger", () => {
  const entry = { startedAt: AT, seconds: 60, sublevelId: "A2.2", skill: "srs" as const };

  it("takes one booking for a visit, and every other one", async () => {
    const ledger = createLedgerStore(createFixedClock(), createTestDb().db);
    await ledger.append(entry);
    await ledger.append({ ...entry, seconds: 90 });
    await ledger.append({ ...entry, skill: "grammar" });
    await ledger.append({ ...entry, sublevelId: "A2.1" });
    await ledger.append({ ...entry, startedAt: "2026-01-15T09:00:00.001Z" });
    expect((await ledger.list()).map((e) => e.seconds)).toEqual([60, 60, 60, 60]);
  });
});

describe("a database of the version before", () => {
  it("is migrated with its data, also a visit that was booked twice", async () => {
    const { sqlite } = createTestDb();
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    sqlite.close();
    const old = new DatabaseSync(":memory:");
    const files = readdirSync("src-tauri/migrations").sort();
    const apply = (names: string[]) => names.forEach((f) => old.exec(readFileSync(`src-tauri/migrations/${f}`, "utf8")));
    apply(files.slice(0, 2));
    const booked = `INSERT INTO ledger (day, started_at, seconds, sublevel_id, skill)
      VALUES ('2026-01-15', '${AT}', 60, 'A2.2', 'srs')`;
    old.exec(`${booked}; ${booked};`);
    apply(files.slice(2));
    old.exec(booked);
    expect(old.prepare("SELECT count(*) AS n FROM ledger").get()).toEqual({ n: 2 });
  });

  it("keeps the cards from before 0006, and keeps a newer card state from then on", async () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    const old = new DatabaseSync(":memory:");
    const files = readdirSync("src-tauri/migrations").sort();
    const apply = (names: string[]) => names.forEach((f) => old.exec(readFileSync(`src-tauri/migrations/${f}`, "utf8")));
    apply(files.filter((f) => f < "0006"));
    old.exec(`INSERT INTO cards (item_id, direction, lemma, state, due, stability, difficulty,
        scheduled_days, learning_steps, reps, lapses, last_review, suspended)
      VALUES ('v-1', 'production', 'Amt', 'review', '${AT}', 1, 1, 1, 0, 3, 0, '${AT}', 0)`);
    const stored = () => old.prepare("SELECT state, reps FROM cards").all();
    apply(files.filter((f) => f >= "0006"));
    expect(stored()).toEqual([{ state: "review", reps: 3 }]);

    const write = (state: string, reps: number) => {
      const card = { itemId: "v-1", direction: "production", lemma: "Amt", state, due: AT, stability: 1, difficulty: 1,
        scheduledDays: 1, learningSteps: 0, reps, lapses: 0, lastReview: AT, suspended: 0 };
      const answer = { itemId: "v-1", direction: "production", rating: "good", at: AT, day: "2026-01-15",
        answeredBy: "self", previousState: "review" };
      old.prepare("INSERT INTO review_writes (card, review) VALUES (?, ?)").run(JSON.stringify(card), JSON.stringify(answer));
    };
    write("learning", 2);
    expect(stored()).toEqual([{ state: "review", reps: 3 }]);
    write("relearning", 4);
    expect(stored()).toEqual([{ state: "relearning", reps: 4 }]);
  });
});

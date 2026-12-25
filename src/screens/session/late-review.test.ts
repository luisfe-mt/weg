// A review save that is given up on can still arrive, after the same card was answered again.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCardStore } from "@/adapters/sqlite/card-store";
import { createReviewLog } from "@/adapters/sqlite/review-log";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { getSublevel } from "@/content/curriculum";
import { cardsFor, review } from "@/engine/scheduler";
import type { Card } from "@/ports/card-store";
import type { Rating } from "@/ports/review-log";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { SAVE_LIMIT_MS, SaveLost } from "./record";
import { giveUp, saveOf } from "./srs/saving";

const item = getSublevel("A2.2").vocabulary[0]!;
const clock = createFixedClock();
const answer = (card: Card, rating: Rating) => review(card, rating, clock, { item, answeredBy: "self" });

afterEach(() => vi.useRealTimers());

describe("a review save that arrives late", () => {
  it("does not take back the answer given after it, and both stay in the log", async () => {
    const t = createTestDb();
    let release = () => {};
    let held = false;
    const db = async () => {
      const real = await t.db();
      return {
        select: real.select,
        execute: (sql: string, params?: unknown[]) => {
          if (held || !/INSERT INTO review_writes/.test(sql)) return real.execute(sql, params);
          held = true;
          return new Promise<Awaited<ReturnType<typeof real.execute>>>(
            (resolve) => (release = () => resolve(real.execute(sql, params))),
          );
        },
      };
    };
    const services = { ...createFakeServices(), cards: createCardStore(db), reviews: createReviewLog(db) };
    const made = cardsFor(item, clock)[0]!;
    await services.cards.addNew([made]);

    vi.useFakeTimers();
    const lost = expect(saveOf(services, answer(made, "again")).run()).rejects.toThrow(SaveLost);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    await lost;
    giveUp(services);
    clock.advance(60_000);
    const second = answer(made, "easy");
    await saveOf(services, second).run();
    release();
    await vi.advanceTimersByTimeAsync(0);

    expect(await services.cards.get(made.itemId, made.direction)).toEqual(second.card);
    expect((await services.reviews.list()).map((r) => r.rating).sort()).toEqual(["again", "easy"]);
  });
});

describe("which card state a review writes", () => {
  async function world() {
    const t = createTestDb();
    const cards = createCardStore(t.db);
    const reviews = createReviewLog(t.db);
    const made = cardsFor(item, clock)[0]!;
    const first = answer(made, "good");
    await reviews.appendWithCard(first.card, first.review);
    const stored = () => cards.get(made.itemId, made.direction);
    return { cards, reviews, made, first, stored };
  }

  it("takes the next answer, also with the clock set back", async () => {
    const { reviews, first, stored } = await world();
    const earlier = createFixedClock(new Date(Date.parse(first.card.lastReview!) - 60 * 60_000).toISOString());
    const next = review(first.card, "good", earlier, { item, answeredBy: "self" });
    await reviews.appendWithCard(next.card, next.review);
    expect(await stored()).toEqual(next.card);
  });

  it("takes a later answer that started from the same card state, also after the first has landed", async () => {
    const { reviews, made, stored } = await world();
    clock.advance(60_000);
    const again = answer(made, "easy");
    await reviews.appendWithCard(again.card, again.review);
    expect(await stored()).toEqual(again.card);
  });

  it("leaves a card that is two answers further", async () => {
    const { reviews, made, first, stored } = await world();
    const next = answer(first.card, "good");
    await reviews.appendWithCard(next.card, next.review);
    clock.advance(60_000);
    const stale = answer(made, "again");
    await reviews.appendWithCard(stale.card, stale.review);
    expect(await stored()).toEqual(next.card);
    expect(await reviews.list()).toHaveLength(3);
  });

  it("does not stop a card from being suspended or restored", async () => {
    const { cards, first, stored } = await world();
    for (const suspended of [true, false]) {
      await cards.save([{ ...first.card, suspended }]);
      expect(await stored()).toEqual({ ...first.card, suspended });
    }
  });
});

describe("a review after the clock was set back by days", () => {
  it("is stored: the card moves on and the log has the real time", async () => {
    const t = createTestDb();
    const cards = createCardStore(t.db);
    const reviews = createReviewLog(t.db);
    const wrong = createFixedClock("2026-02-20T09:00:00.000Z");
    const right = createFixedClock("2026-02-10T09:00:00.000Z");
    const first = review(cardsFor(item, wrong)[0]!, "easy", wrong, { item, answeredBy: "self" });
    await reviews.appendWithCard(first.card, first.review);
    const second = review(first.card, "good", right, { item, answeredBy: "self" });
    await reviews.appendWithCard(second.card, second.review);
    expect(await cards.get(second.card.itemId, second.card.direction)).toEqual(second.card);
    expect((await reviews.list()).map((r) => r.at)).toEqual([second.review.at, first.review.at]);
  });
});

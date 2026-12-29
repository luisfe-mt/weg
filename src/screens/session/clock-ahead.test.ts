// Cards answered while the computer clock was ahead must come back once it is right again.
import { describe, expect, it } from "vitest";
import { createCardStore } from "@/adapters/sqlite/card-store";
import { createReviewLog } from "@/adapters/sqlite/review-log";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { getSublevel } from "@/content/curriculum";
import { cardsFor, dueBounds, review } from "@/engine/scheduler";
import type { Card } from "@/ports/card-store";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createCardStore as createFakeCardStore } from "@/test/fakes/stores";
import { loadQueue } from "./srs/load";

const sublevel = getSublevel("A2.2");
const item = sublevel.vocabulary[0]!;
const HOUR = 3_600_000;
const NOW = "2026-02-10T09:00:00.000Z";
const after = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();

/** Both directions of one word, answered and not due for a year. */
const answeredAt = (lastReview: string, over: Partial<Card> = {}): Card[] =>
  cardsFor(item, createFixedClock(NOW)).map((card) => ({
    ...card,
    state: "review",
    reps: 1,
    due: after(365 * 24 * HOUR),
    lastReview,
    ...over,
  }));

describe.each([
  ["the SQLite store", () => createCardStore(createTestDb().db)],
  ["the fake store", createFakeCardStore],
])("due cards in %s, with a last review after now", (_name, store) => {
  const dueAfter = async (cards: Card[]) => {
    const stored = store();
    await stored.save(cards);
    return (await stored.due(...dueBounds(createFixedClock(NOW)))).map((c) => c.direction).sort();
  };

  it("leaves a card reviewed up to 24 hours ahead to its due date", async () => {
    expect(await dueAfter(answeredAt(after(HOUR)))).toEqual([]);
    expect(await dueAfter(answeredAt(after(24 * HOUR)))).toEqual([]);
  });

  it("takes both directions of a word reviewed more than 24 hours ahead", async () => {
    expect(await dueAfter(answeredAt(after(24 * HOUR + 1)))).toEqual(["production", "recognition"]);
  });

  it("leaves a suspended card out", async () => {
    expect(await dueAfter(answeredAt(after(48 * HOUR), { suspended: true }))).toEqual([]);
  });
});

it("offers a card answered under a wrong clock again, once, and schedules it from now", async () => {
  const t = createTestDb();
  const right = createFixedClock(NOW);
  const wrong = createFixedClock("2027-02-10T09:00:00.000Z");
  const services = { ...createFakeServices(), clock: right, cards: createCardStore(t.db), reviews: createReviewLog(t.db) };
  const made = cardsFor(item, wrong)[0]!;
  await services.cards.addNew([made]);
  const first = review(made, "easy", wrong, { item, answeredBy: "self" });
  await services.reviews.appendWithCard(first.card, first.review);
  const offered = async () =>
    (await loadQueue(sublevel, services)).entries.find((e) => e.card?.itemId === item.id && e.card.state !== "new")?.card;

  const card = (await offered())!;
  expect(card).toEqual(first.card);
  const second = review(card, "good", right, { item, answeredBy: "self" });
  await services.reviews.appendWithCard(second.card, second.review);

  expect(second.card.lastReview).toBe(NOW);
  expect(second.card.due > NOW && second.card.due < first.card.due).toBe(true);
  expect(await offered()).toBeUndefined();
});

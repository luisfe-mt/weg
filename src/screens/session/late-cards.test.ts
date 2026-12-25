// A card save that is given up on can still arrive, over a card that was answered since.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCardStore } from "@/adapters/sqlite/card-store";
import { createReviewLog } from "@/adapters/sqlite/review-log";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { getSublevel } from "@/content/curriculum";
import { review } from "@/engine/scheduler";
import { createFakeServices } from "@/test/fakes/services";
import { addCard } from "./read/addCard";
import { record, SAVE_LIMIT_MS, SaveLost } from "./record";
import { loadQueue } from "./srs/load";
import type { Services } from "./types";

const sublevel = getSublevel("A2.2");

afterEach(() => vi.useRealTimers());

/** Real card and review tables, where the first write of cards arrives only when `release` is called. */
function world() {
  const t = createTestDb();
  let release: (() => void) | undefined;
  let held = false;
  const db = async () => {
    const real = await t.db();
    return {
      select: real.select,
      execute: (sql: string, params?: unknown[]) => {
        if (held || !/INSERT INTO cards/.test(sql)) return real.execute(sql, params);
        held = true;
        return new Promise<Awaited<ReturnType<typeof real.execute>>>(
          (resolve) => (release = () => resolve(real.execute(sql, params))),
        );
      },
    };
  };
  const services: Services = { ...createFakeServices(), cards: createCardStore(db), reviews: createReviewLog(db) };
  return { services, release: () => release!() };
}

async function answerFirstCard({ cards, reviews, clock }: Services) {
  const card = (await cards.all())[0]!;
  const item = sublevel.vocabulary.find((v) => v.id === card.itemId)!;
  const result = review(card, "good", clock, { item, answeredBy: "self" });
  await reviews.appendWithCard(result.card, result.review);
  return result.card;
}

describe.each([
  ["the day's new cards", (services: Services) => loadQueue(sublevel, services).then(() => {})],
  [
    "the cards of a tapped word",
    (services: Services) => record(services, async () => void (await addCard(sublevel.vocabulary[0]!, services))),
  ],
])("a late save of %s", (_name, save) => {
  it("is given up on after the limit", async () => {
    const { services } = world();
    vi.useFakeTimers();
    const first = expect(save(services)).rejects.toThrow(SaveLost);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    await first;
  });

  it("leaves a card that was answered after the second try as it is", async () => {
    const { services, release } = world();
    vi.useFakeTimers();
    const first = expect(save(services)).rejects.toThrow(SaveLost);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    await first;
    await save(services);
    const answered = await answerFirstCard(services);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(await services.cards.get(answered.itemId, answered.direction)).toEqual(answered);
  });
});

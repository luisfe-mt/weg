// In-memory versions of the storage ports. They copy on the way in and out, as a database does,
// so a test cannot pass by changing an object it still holds.
import type { Clock } from "../../ports/clock";
import { createFixedClock } from "./clock";
import type { AiCall, AiCallLog } from "../../ports/ai-call-log";
import type { Attempt, AttemptStore } from "../../ports/attempt-store";
import type { Card, CardStore } from "../../ports/card-store";
import type { ErrorEntry, ErrorLog } from "../../ports/error-log";
import type { KnownLemmas } from "../../ports/known-lemmas";
import type { LedgerEntry, LedgerStore } from "../../ports/ledger-store";
import type { PronunciationSource } from "../../ports/pronunciation-source";
import type { LemmaSource, LemmaTables } from "../../ports/lemma-source";
import type { Review, ReviewLog } from "../../ports/review-log";
import type { Settings, SettingsStore } from "../../ports/settings-store";
import type { StoredText, TextStore } from "../../ports/text-store";

const copy = <T>(value: T): T => structuredClone(value);

/** Copies of the entries at or after `since`, oldest first. ISO times compare as strings. */
const since = <T extends { at: string }>(entries: T[], from = ""): T[] =>
  copy(entries.filter((e) => e.at >= from)).sort((a, b) => a.at.localeCompare(b.at));

export function createCardStore(): CardStore {
  const cards = new Map<string, Card>();
  const key = (itemId: string, direction: string) => `${itemId} ${direction}`;
  return {
    get: async (itemId, direction) => copy(cards.get(key(itemId, direction))),
    all: async () => copy([...cards.values()]),
    due: async (at, reviewedAfter) =>
      copy(
        [...cards.values()].filter((c) => !c.suspended && (c.due <= at || (c.lastReview ?? "") > reviewedAfter)),
      ).sort((a, b) => a.due.localeCompare(b.due)),
    addNew: async (added) => {
      for (const c of added) if (!cards.has(key(c.itemId, c.direction))) cards.set(key(c.itemId, c.direction), copy(c));
    },
    save: async (saved) => {
      for (const c of saved) cards.set(key(c.itemId, c.direction), copy(c));
    },
  };
}

/** Takes the card store because the real table has a foreign key to the card. */
export function createReviewLog(cards: CardStore): ReviewLog {
  const reviews: Review[] = [];
  const append = async (review: Review) => {
    if (!(await cards.get(review.itemId, review.direction))) {
      throw new Error(`no card ${review.itemId} ${review.direction} to review`);
    }
    reviews.push(copy(review));
  };
  return {
    append,
    appendWithCard: async (card, review) => {
      // As the real store: fewer answers, or as many and an earlier last one, leaves the card.
      const old = await cards.get(card.itemId, card.direction);
      const older =
        old && (card.reps < old.reps || (card.reps === old.reps && (card.lastReview ?? "") < (old.lastReview ?? "")));
      if (!older) await cards.save([card]);
      await append(review);
    },
    list: async (filter) => {
      const day = filter?.introducedOn;
      const first = reviews.filter((r) => r.previousState === "new");
      const items = new Set(first.filter((r) => r.day === day).map((r) => r.itemId));
      return since(day === undefined ? reviews : first.filter((r) => items.has(r.itemId)), filter?.since);
    },
  };
}

export function createLedgerStore(clock: Clock = createFixedClock()): LedgerStore {
  const entries: LedgerEntry[] = [];
  return {
    append: async (entry) =>
      void entries.push({ ...copy(entry), day: clock.localDay(new Date(entry.startedAt)).key }),
    list: async (filter) =>
      copy(entries.filter((e) => !filter?.sublevelId || e.sublevelId === filter.sublevelId)).sort((a, b) =>
        a.startedAt.localeCompare(b.startedAt),
      ),
  };
}

export function createErrorLog(): ErrorLog {
  const errors: ErrorEntry[] = [];
  return {
    add: async (entries) => void errors.push(...copy([...entries])),
    list: async (filter) => since(errors, filter?.since),
  };
}

export function createTextStore(): TextStore {
  const texts: StoredText[] = [];
  return {
    save: async (text) => {
      const stored = { ...copy(text), id: `text-${texts.length + 1}` };
      texts.push(stored);
      return copy(stored);
    },
    list: async (filter) =>
      copy(texts.filter((t) => t.sublevelId === filter.sublevelId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

export function createAttemptStore(): AttemptStore {
  const attempts: Attempt[] = [];
  return {
    save: async (attempt) => {
      const stored = { ...copy(attempt), id: `attempt-${attempts.length + 1}` };
      attempts.push(stored);
      return copy(stored);
    },
    list: async (filter) =>
      since(
        attempts.filter(
          (a) => (!filter?.sublevelId || a.sublevelId === filter.sublevelId) && (!filter?.kind || a.kind === filter.kind),
        ),
      ),
  };
}

export function createKnownLemmas(initial: Iterable<string> = []): KnownLemmas {
  const known = new Set(initial);
  return {
    all: async () => new Set(known),
    add: async (lemmas) => {
      for (const l of lemmas) known.add(l);
    },
    remove: async (lemmas) => {
      for (const l of lemmas) known.delete(l);
    },
  };
}

/** Tests pass just the few words they need. */
export function createLemmaSource(tables: LemmaTables = { lemmas: new Map(), forms: new Map() }): LemmaSource {
  return { load: async () => tables };
}

/** Keyed by lemma. */
export function createPronunciationSource(said: Record<string, string[]> = {}): PronunciationSource {
  return { of: async (item) => said[item.lemma] ?? [] };
}

export function createSettingsStore(initial: Partial<Settings> = {}): SettingsStore {
  const values: Partial<Settings> = copy(initial);
  return {
    get: async (key) => copy(values[key]),
    set: async (key, value) => {
      values[key] = copy(value);
    },
  };
}

export function createAiCallLog(): AiCallLog {
  const calls: AiCall[] = [];
  return {
    add: async (call) => void calls.push(copy(call)),
    list: async (filter) => since(calls, filter?.since),
  };
}

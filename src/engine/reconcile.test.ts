import { describe, expect, it } from "vitest";
import type { Sublevel } from "../content/types";
import type { Card } from "../ports/card-store";
import type { ErrorEntry } from "../ports/error-log";
import { reconcile, versionsChanged } from "./reconcile";

const sublevel = (id: string, specVersion: number, words: string[], grammar: string[] = [], theme = "t-home") =>
  ({
    id,
    specVersion,
    themes: [{ id: theme }],
    vocabulary: words.map((w) => ({ id: w, themes: [theme] })),
    grammar: grammar.map((g) => ({ id: g })),
  }) as unknown as Sublevel;

const card = (itemId: string, over: Partial<Card> = {}): Card => ({
  itemId,
  direction: "production",
  lemma: itemId,
  state: "review",
  due: "2026-01-15T08:00:00.000Z",
  stability: 3,
  difficulty: 5,
  scheduledDays: 3,
  learningSteps: 0,
  reps: 4,
  lapses: 1,
  lastReview: "2026-01-12T08:00:00.000Z",
  suspended: false,
  ...over,
});

const error = (grammarPointId?: string): ErrorEntry => ({
  at: "2026-01-15T08:00:00.000Z",
  source: "drill",
  sublevelId: "A2.2",
  tags: [],
  grammarPointId,
  wrong: "x",
  right: "y",
});

const seen = { "A2.2": 1 };
const run = (sublevels: Sublevel[], cards: Card[] = [], errors: ErrorEntry[] = [], was: Record<string, number> = seen) =>
  reconcile({ seen: was, sublevels, cards, errors });

describe("reconcile", () => {
  it("suspends every card of a removed word and keeps the rest of the card", () => {
    const gone = [card("v-gone"), card("v-gone", { direction: "recognition" })];
    const result = run([sublevel("A2.2", 2, ["v-kept", "v-new"])], [card("v-kept"), ...gone]);
    expect(result.suspend).toEqual(gone.map((c) => ({ ...c, suspended: true })));
    expect(result.restore).toEqual([]);
    expect(result.seen).toEqual({ "A2.2": 2 });
  });

  it("does not take a word that moved to another sublevel as removed", () => {
    const result = run([sublevel("A2.2", 2, []), sublevel("B1.1", 1, ["v-moved"])], [card("v-moved")]);
    expect(result.suspend).toEqual([]);
  });

  it("changes no card for a renamed theme", () => {
    const result = run([sublevel("A2.2", 2, ["v-a"], ["g-a"], "t-renamed")], [card("v-a")], [error("g-a")]);
    expect(result).toEqual({ suspend: [], restore: [], removedGrammarIds: [], seen: { "A2.2": 2 } });
  });

  it("does nothing while the versions are unchanged", () => {
    const result = run([sublevel("A2.2", 1, [])], [card("v-gone")], [error("g-gone")]);
    expect(result).toEqual({ suspend: [], restore: [], removedGrammarIds: [], seen });
  });

  it("reports removed grammar points once each", () => {
    const errors = [error("g-z"), error("g-kept"), error("g-b"), error("g-z"), error()];
    expect(run([sublevel("A2.2", 2, [], ["g-kept"])], [], errors).removedGrammarIds).toEqual(["g-b", "g-z"]);
  });

  it("makes a card active again when its word is back", () => {
    const back = card("v-back", { suspended: true });
    expect(run([sublevel("A2.2", 2, ["v-back"])], [back]).restore).toEqual([{ ...back, suspended: false }]);
  });

  it("leaves alone the stand-in for a card that cannot be read", () => {
    const damaged = card("v-a", { suspended: true, lemma: "" });
    const result = run([sublevel("A2.2", 2, ["v-a"])], [damaged, { ...damaged, itemId: "v-gone" }]);
    expect(result.restore).toEqual([]);
    expect(result.suspend).toEqual([]);
  });
});

describe("versionsChanged", () => {
  it.each([
    [{}, true],
    [{ "A2.2": 1 }, true],
    [{ "A2.2": 3 }, true],
    [{ "A2.2": 2 }, false],
  ])("compares %j with version 2", (was, changed) => {
    expect(versionsChanged(was, [sublevel("A2.2", 2, [])])).toBe(changed);
  });
});

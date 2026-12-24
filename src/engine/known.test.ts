// @vitest-environment node
// Node, to read the real word tables through the script's loader.
import { describe, expect, it } from "vitest";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Card } from "../ports/card-store";
import { createCardStore, createKnownLemmas } from "../test/fakes/stores";
import { checkCoverage, isShowable } from "./coverage";
import { updateKnownWords } from "./known";

const sublevels = listSublevels();
const a22 = getSublevel("A2.2");

const card = (itemId: string, lemma: string, state: Card["state"]): Card => ({
  itemId,
  direction: "production",
  lemma,
  state,
  due: "2026-01-15T09:00:00.000Z",
  stability: 1,
  difficulty: 1,
  scheduledDays: 1,
  learningSteps: 0,
  reps: 1,
  lapses: 0,
  lastReview: null,
  suspended: false,
});

const stores = () => ({ known: createKnownLemmas(), cards: createCardStore() });
const lemmasOf = (...ids: string[]) => ids.flatMap((id) => getSublevel(id as "A1.1").vocabulary.map((v) => v.lemma));

// Written for this test, about a morning in a student flat.
const TEXT = `Ich wohne in einer kleinen Wohnung in der Stadt. Am Morgen stehe ich früh auf und trinke
einen Kaffee. Dann fahre ich mit dem Bus zur Universität. Dort lerne ich Deutsch, weil ich hier
arbeiten möchte. Am Abend koche ich mit meinem Freund und wir essen zusammen. Am Wochenende kaufe
ich Brot, Käse und Äpfel im Supermarkt.`;

describe("updateKnownWords", () => {
  it("knows the vocabulary of every earlier sublevel, and none of its own or a later one", async () => {
    const deps = stores();
    await updateKnownWords(a22, sublevels, deps);
    expect(await deps.known.all()).toEqual(new Set(lemmasOf("A1.1", "A1.2", "A2.1")));
  });

  it("lets a new A2.2 learner read a normal text", async () => {
    const deps = stores();
    const tables = loadLemmaData();
    const measure = async () => checkCoverage(TEXT, await deps.known.all(), tables, new Set());
    expect(isShowable(await measure())).toBe(false);
    await updateKnownWords(a22, sublevels, deps);
    const result = await measure();
    expect(result.tokenCount).toBeGreaterThanOrEqual(40);
    expect(isShowable(result), JSON.stringify(result.unknown)).toBe(true);
  });

  it("adds the words whose cards are in review", async () => {
    const deps = stores();
    await deps.cards.save([card("v-1", "Zollstock", "review"), card("v-2", "Quitte", "learning")]);
    await updateKnownWords(a22, sublevels, deps);
    const known = await deps.known.all();
    expect(known.has("Zollstock")).toBe(true);
    expect(known.has("Quitte")).toBe(false);
  });

  it("can be run again", async () => {
    const deps = stores();
    await updateKnownWords(a22, sublevels, deps);
    const once = await deps.known.all();
    await updateKnownWords(a22, sublevels, deps);
    expect(await deps.known.all()).toEqual(once);
  });
});

// @vitest-environment node
// Node, to read the real word tables through the script's loader.
import { describe, expect, it } from "vitest";
import { loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Card } from "../ports/card-store";
import { createFixedClock } from "../test/fakes/clock";
import { createCardStore, createKnownLemmas } from "../test/fakes/stores";
import { checkCoverage, isShowable } from "./coverage";
import { updateKnownWords } from "./known";
import { cardsFor, review } from "./scheduler";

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

// Written for this test. It needs words that are first taught in A1.2 (doctor, flat) and in A2.1
// (university, travel).
const TEXT = `Ich wohne im Wohnheim. Meine Küche ist klein, aber ich habe einen Balkon. Heute habe ich
Fieber und Halsschmerzen. Ich rufe in der Praxis an und bekomme einen Termin beim Arzt. Dann gehe ich
in die Apotheke. Morgen schreibe ich eine Klausur an der Universität, und der Dozent wartet. Im Urlaub
packe ich meinen Koffer und fahre ans Meer.`;

describe("updateKnownWords", () => {
  it("knows the vocabulary of every earlier sublevel, and none of its own or a later one", async () => {
    const deps = stores();
    await updateKnownWords(a22, sublevels, deps);
    expect(await deps.known.all()).toEqual(new Set(lemmasOf("A1.1", "A1.2", "A2.1")));
  });

  it("lets a new A2.2 learner read a text that needs A1.2 and A2.1 words", async () => {
    const deps = stores();
    const tables = loadLemmaData();
    await updateKnownWords(a22, sublevels, deps);
    const known = await deps.known.all();
    const result = checkCoverage(TEXT, known, tables, new Set());
    expect(result.tokenCount).toBeGreaterThanOrEqual(40);
    expect(isShowable(result), JSON.stringify(result.unknown)).toBe(true);
    // Without the words either sublevel adds, the text is too hard.
    for (const level of ["A1.2", "A2.1"]) {
      const others = ["A1.1", "A1.2", "A2.1"].filter((id) => id !== level);
      const without = new Set(lemmasOf(...others));
      expect(isShowable(checkCoverage(TEXT, without, tables, new Set())), level).toBe(false);
    }
  });

  it("adds the words whose cards are in review", async () => {
    const deps = stores();
    await deps.cards.save([card("v-1", "Zollstock", "review"), card("v-2", "Quitte", "learning")]);
    await updateKnownWords(a22, sublevels, deps);
    const known = await deps.known.all();
    expect(known.has("Zollstock")).toBe(true);
    expect(known.has("Quitte")).toBe(false);
  });

  it("keeps a word that was learned and then answered wrong", async () => {
    const deps = stores();
    await deps.cards.save([{ ...card("v-1", "Zollstock", "relearning"), lapses: 1 }]);
    await updateKnownWords(a22, sublevels, deps);
    expect((await deps.known.all()).has("Zollstock")).toBe(true);
  });

  it("follows a correction from C1.2 to A2.2 and back, and keeps what the learner answered", async () => {
    const deps = stores();
    const c12 = getSublevel("C1.2");
    const clock = createFixedClock();
    await updateKnownWords(c12, sublevels, deps);
    const atC12 = await deps.known.all();

    // A card for a C1.2 word, answered right until it is learned.
    const item = c12.vocabulary.find((v) => !atC12.has(v.lemma))!;
    const made = cardsFor(item, clock).find((c) => c.direction === "production")!;
    const answered = review(made, "easy", clock, { item, answeredBy: "self" }).card;
    await deps.cards.save([answered]);

    await updateKnownWords(a22, sublevels, deps);
    expect(await deps.known.all()).toEqual(new Set([...lemmasOf("A1.1", "A1.2", "A2.1"), item.lemma]));
    expect(await deps.cards.all()).toEqual([answered]);

    await updateKnownWords(c12, sublevels, deps);
    expect(await deps.known.all()).toEqual(new Set([...atC12, item.lemma]));
  });

  it("can be run again", async () => {
    const deps = stores();
    await updateKnownWords(a22, sublevels, deps);
    const once = await deps.known.all();
    await updateKnownWords(a22, sublevels, deps);
    expect(await deps.known.all()).toEqual(once);
  });
});

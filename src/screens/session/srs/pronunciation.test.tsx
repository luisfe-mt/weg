// The pronunciation on the word cards: only with the answer, and never in the way.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createPronunciationSource as createTable } from "@/adapters/pronunciation-table";
import { Pronunciation } from "@/components/Pronunciation";
import { getSublevel, listSublevels } from "@/content/curriculum";
import type { VocabularyItem } from "@/content/types";
import { cardsFor } from "@/engine/scheduler";
import type { Card } from "@/ports/card-store";
import type { PronunciationSource } from "@/ports/pronunciation-source";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createPronunciationSource } from "@/test/fakes/stores";
import { WordCard } from "../read/WordCard";
import { SrsBlock } from "../SrsBlock";
import { Production } from "./Production";
import { Recognition } from "./Recognition";

const base = {
  sublevel: "A2.2",
  frequencyRank: 1,
  example: { de: "Beispiel.", en: "Example.", es: "Ejemplo." },
  translations: { en: ["meaning"] as string[], es: ["significado"] as string[] },
} as const;
const noun = (lemma: string, article: "der" | "die" | "das", more = {}): VocabularyItem => ({
  ...base,
  id: `t-${lemma}-${article}`,
  lemma,
  pos: "noun",
  article,
  plural: null,
  ...more,
});
const wohnung = noun("Wohnung", "die");
const said = createPronunciationSource({ Wohnung: ["/ˈvoːnʊŋ/"], bekommen: ["/bəˈkɔmən/"] });
const settle = () => act(async () => {});
const shown = () => screen.queryByText("/ˈvoːnʊŋ/");

describe("pronunciation on a word", () => {
  it("comes with the answer of a production card, not before", async () => {
    render(
      <Production
        item={wohnung}
        queue={{ entries: [], others: new Set(), course: [wohnung], fresh: new Set() }}
        l1="en"
        pronunciations={said}
        onAnswer={vi.fn()}
      />,
    );
    await settle();
    expect(shown()).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "die Wohnung" } });
    fireEvent.click(screen.getByRole("button", { name: "Check (Enter)" }));
    await settle();
    expect(shown()).not.toBeNull();
    expect(screen.getByText("Pronunciation:").getAttribute("lang")).toBe("en");
  });

  it("comes with the meaning of a recognition card, not before", async () => {
    render(<Recognition item={wohnung} l1="es" paused={false} pronunciations={said} onAnswer={vi.fn()} />);
    await settle();
    expect(shown()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show meaning (Space)" }));
    await settle();
    expect(shown()).not.toBeNull();
    expect(screen.queryByText("Pronunciación:")).not.toBeNull();
  });

  it("is on the card of a word tapped in a text", async () => {
    const word = { written: "Wohnung", bases: ["Wohnung"], items: [wohnung], isNew: false };
    render(<WordCard word={word} statuses={{}} l1="en" pronunciations={said} onAdd={vi.fn()} onClose={vi.fn()} />);
    await settle();
    expect(shown()).not.toBeNull();
  });

  it("joins two with or", async () => {
    const source = createPronunciationSource({ Wohnung: ["/a/", "/b/"] });
    const { container } = render(<Pronunciation item={wohnung} l1="es" source={source} />);
    await settle();
    expect(container.textContent).toBe("Pronunciación: /a/ o /b/");
  });

  it("shows nothing for a word without one", async () => {
    const { container } = render(<Pronunciation item={wohnung} l1="en" source={createPronunciationSource()} />);
    await settle();
    expect(container.childElementCount).toBe(0);
  });

  it("shows nothing and breaks nothing when the table cannot be loaded", async () => {
    const source: PronunciationSource = { of: () => Promise.reject(new Error("no table")) };
    render(<Recognition item={wohnung} l1="en" paused={false} pronunciations={source} onAnswer={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Show meaning (Space)" }));
    await settle();
    expect(screen.queryByText("Pronunciation:")).toBeNull();
    expect(screen.queryByText("meaning")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Good (3)" })).not.toBeNull();
  });
});

describe("pronunciation in the words block", () => {
  const byId = (id: string) => listSublevels().flatMap((s) => s.vocabulary).find((item) => item.id === id)!;
  const word = byId("v-wohnung");
  const PAST = "2026-01-10T09:00:00.000Z";
  const ofBekommen = () => screen.queryByText("/bəˈkɔmən/");
  const block = async (item: VocabularyItem, cards: Card[] = []) => {
    const services = { ...createFakeServices(), pronunciations: said };
    if (cards.length) await services.cards.save(cards);
    render(
      <SrsBlock
        block={{ kind: "srs", minutes: 15, done: false }}
        plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
        sublevel={{ ...getSublevel("A2.2"), vocabulary: [item] }}
        l1="en"
        services={services}
        paused={false}
        secondsDone={0}
        onDone={vi.fn()}
      />,
    );
    await settle();
    await settle();
  };
  it("is on the card of a new word", async () => {
    await block(word);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(shown()).not.toBeNull();
  });

  it('comes with the word after "Show the word", not before', async () => {
    // A due production card, answered with another right word so that the way out appears.
    const bekommen = byId("v-bekommen");
    const due = cardsFor(bekommen, createFixedClock(PAST))
      .filter((c) => c.direction === "production")
      .map((c): Card => ({ ...c, state: "review", stability: 5, difficulty: 5, reps: 2, lastReview: PAST }));
    await block(bekommen, due);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "erhalten" } });
    fireEvent.click(screen.getByRole("button", { name: "Check (Enter)" }));
    await settle();
    expect(ofBekommen()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the word" }));
    await settle();
    expect(ofBekommen()).not.toBeNull();
  });
});

describe("the pronunciation table", () => {
  const tsv = ["lemma\twords\tipa\tsecond", "Band\tnoun\t/bant/\t/bɛnt/", "Band\tnoun:die\t/bɛnt/", ""].join("\n");

  it("looks up lemma, part of speech and gender", async () => {
    const table = createTable(async () => tsv);
    expect(await table.of(noun("Band", "die"))).toEqual(["/bɛnt/"]);
    expect(await table.of(noun("Band", "der"))).toEqual(["/bant/", "/bɛnt/"]);
    expect(await table.of(noun("Band", "die", { pluralOnly: true }))).toEqual(["/bant/", "/bɛnt/"]);
    expect(await table.of(noun("Haus", "das"))).toEqual([]);
  });

  it("is not loaded for a phrase, and is tried again after a failed load", async () => {
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error("gone")).mockResolvedValue(tsv);
    const table = createTable(read);
    expect(read).not.toHaveBeenCalled();
    expect(await table.of({ ...base, id: "t-p", lemma: "Guten Tag", pos: "phrase" })).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    await expect(table.of(noun("Band", "die"))).rejects.toThrow("gone");
    expect(await table.of(noun("Band", "die"))).toEqual(["/bɛnt/"]);
  });

  it("reads the table that ships with the app", async () => {
    expect(await createTable().of(wohnung)).toEqual(["/ˈvoːnʊŋ/"]);
  });
});

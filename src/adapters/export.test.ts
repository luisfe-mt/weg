// @vitest-environment node
import { describe, expect, it } from "vitest";
import { listSublevels } from "@/content/curriculum";
import type { VocabularyItem } from "@/content/types";
import { createFakeProviderSettings } from "@/test/fakes/provider-settings";
import { createDataExport } from "./export";
import { createTestDb } from "./sqlite/test-db";

const ADDRESS = "https://api.groq.com/openai/v1";
const KEY = "test-key-not-real";

const flat = {
  id: "v-wohnung",
  lemma: "Wohnung",
  pos: "noun",
  article: "die",
  plural: "Wohnungen",
  sublevel: "A2.2",
  frequencyRank: 1,
  translations: { en: ["flat <b>"], es: ["piso", "apartamento"] },
  example: { de: "Die Wohnung ist\tklein.", en: "", es: "" },
} as VocabularyItem;

async function setUp(words: VocabularyItem[] = [flat]) {
  const t = createTestDb();
  const provider = createFakeProviderSettings(ADDRESS);
  await provider.saveKey(ADDRESS, KEY);
  const written: { kind: string; contents: string }[] = [];
  const invoke = (async (command: string, args: { kind: string; contents: string }) => {
    expect(command).toBe("save_export");
    written.push(args);
    return "C:\\Downloads\\file";
  }) as never;
  const data = createDataExport({ provider, db: t.db, invoke, vocabulary: () => words });
  const card = (item: string, direction: string) =>
    t.sqlite
      .prepare("INSERT INTO cards VALUES (?, ?, 'x', 'new', '2026-01-01T00:00:00.000Z', 0, 0, 0, 0, 0, 0, NULL, 0)")
      .run(item, direction);
  return { ...t, data, written, card };
}

describe("JSON export", () => {
  it("names every table of the migrations", async () => {
    const t = await setUp();
    await t.data.json();
    const inDatabase = t.sqlite
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((row) => row.name);
    expect(Object.keys(JSON.parse(t.written[0]!.contents).tables).sort()).toEqual(inDatabase);
  });

  it("holds the rows, the settings and the provider's address, and no key", async () => {
    const t = await setUp();
    t.card("v-wohnung", "production");
    t.sqlite.exec("INSERT INTO app_meta (key, value) VALUES ('dailyMinutes', '60')");
    expect(await t.data.json()).toBe("C:\\Downloads\\file");
    const { kind, contents } = t.written[0]!;
    expect(kind).toBe("json");
    const file = JSON.parse(contents);
    expect(file.providerAddress).toBe(ADDRESS);
    expect(file.tables.cards).toHaveLength(1);
    expect(file.tables.app_meta).toContainEqual({ key: "dailyMinutes", value: "60" });
    expect(contents).not.toContain(KEY);
  });
});

describe("Anki export", () => {
  it("hands Rust one escaped note for each card, asked the way the card asks", async () => {
    const t = await setUp();
    t.card("v-wohnung", "production");
    t.card("v-wohnung", "recognition");
    t.card("v-gone", "production");
    expect(await t.data.anki("en")).toEqual({ path: "C:\\Downloads\\file", cards: 2, skipped: 1 });
    const word = "die Wohnung, die Wohnungen<br><i>Die Wohnung ist klein.</i>";
    expect(t.written[0]!.kind).toBe("anki");
    expect(JSON.parse(t.written[0]!.contents)).toEqual([
      { id: "weg-v-wohnung-production", front: "flat &lt;b&gt;", back: word },
      { id: "weg-v-wohnung-recognition", front: word, back: "flat &lt;b&gt;" },
    ]);
  });

  it("hands over an empty list for a learner without cards", async () => {
    const t = await setUp();
    expect(await t.data.anki("en")).toMatchObject({ cards: 0, skipped: 0 });
    expect(t.written[0]!.contents).toBe("[]");
  });

  it("tells apart words that mean the same, on the side that is asked", async () => {
    const word = (lemma: string) =>
      ({ ...flat, id: `v-${lemma}`, lemma, pos: "adverb", translations: { en: ["now"], es: ["ya"] } }) as VocabularyItem;
    const t = await setUp(["jetzt", "nun", "nur", "nu"].map(word));
    for (const lemma of ["jetzt", "nun", "nu"]) t.card(`v-${lemma}`, "production");
    t.card("v-jetzt", "recognition");
    await t.data.anki("en");
    const notes: { front: string; back: string }[] = JSON.parse(t.written[0]!.contents);
    // In the order of the ids: jetzt (both ways), nu, nun.
    expect([notes[0]!.front, notes[2]!.front, notes[3]!.front]).toEqual(["now (j····)", "now (n·)", "now (n··)"]);
    expect(notes[1]!.back).toBe("now");
  });

  it("shows the letters that differ and the example sentence where the first letters would give too much", async () => {
    const word = (lemma: string, en: string) =>
      ({ ...flat, id: `v-${lemma}`, lemma, pos: "noun", translations: { en: ["police"], es: ["policía"] }, example: { de: "x", en, es: "" } }) as VocabularyItem;
    const t = await setUp([word("Polizei", "Call the <police>."), word("Polizist", "A Polizist helps.")]);
    t.card("v-Polizei", "production");
    t.card("v-Polizist", "production");
    await t.data.anki("en");
    const fronts = (JSON.parse(t.written[0]!.contents) as { front: string }[]).map((note) => note.front);
    expect(fronts).toEqual(["police (P····e·)<br><i>Call the &lt;police&gt;.</i>", "police (P····i··)<br><i>A … helps.</i>"]);
  });

  it("gives no word of the course away on the side that asks for it, and tells all apart", async () => {
    const words = listSublevels().flatMap((sublevel) => sublevel.vocabulary);
    const t = await setUp(words);
    for (const item of words) t.card(item.id, "production");
    for (const l1 of ["en", "es"] as const) {
      await t.data.anki(l1);
      const notes = JSON.parse(t.written.at(-1)!.contents) as { id: string; front: string }[];
      const byId = new Map(words.map((item) => [`weg-${item.id}-production`, item]));
      const meanings = new Map<string, number>();
      for (const item of words) {
        const meaning = item.translations[l1].join(", ");
        meanings.set(meaning, (meanings.get(meaning) ?? 0) + 1);
      }
      const shared = notes.filter((note) => meanings.get(byId.get(note.id)!.translations[l1].join(", "))! > 1);
      expect(shared.length).toBeGreaterThan(100);
      for (const { id, front } of shared) {
        const lemma = byId.get(id)!.lemma;
        const [question, sentence = ""] = front.split("<br>");
        expect(sentence.toLowerCase(), front).not.toContain(lemma.toLowerCase());
        const dotted = /\(([^()]*·[^()]*)\)$/.exec(question!)?.[1];
        if (dotted !== undefined) expect(dotted.replaceAll("·", "").length, front).toBeLessThanOrEqual(Math.ceil(lemma.length / 2));
      }
      expect(new Set(shared.map((note) => note.front)).size).toBe(shared.length);
    }
  });

  it("uses the learner's language", async () => {
    const t = await setUp();
    t.card("v-wohnung", "production");
    await t.data.anki("es");
    expect(t.written[0]!.contents).toContain("piso, apartamento");
  });
});

describe("delete all", () => {
  it("closes the database before Rust deletes it, and passes on what is left", async () => {
    const steps: string[] = [];
    const data = createDataExport({
      provider: createFakeProviderSettings(),
      closeDb: async () => void steps.push("close"),
      invoke: (async (command: string) => {
        steps.push(command);
        return [{ kind: "file", name: "weg.db" }];
      }) as never,
    });
    expect(await data.deleteAll()).toEqual([{ kind: "file", name: "weg.db" }]);
    expect(steps).toEqual(["close", "delete_all_data"]);
  });
});

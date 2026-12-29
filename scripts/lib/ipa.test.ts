import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatIpa, formatShown, loadIpaTable, parseIpa, pronunciation, shownIpa, SHOWN_INSTEAD, sliceEntry } from "./ipa.mjs";
import type { IpaEntry } from "./ipa.mjs";

type Sound = string | [string, string];

// A tiny kaikki.org line.
function entry(pos: string, sounds: Sound[], gender?: string, form = false) {
  return {
    pos,
    senses: [{ tags: [gender, form ? "form-of" : undefined].filter(Boolean) }],
    sounds: sounds.map((s) => (typeof s === "string" ? { ipa: s } : { ipa: s[0], tags: [s[1]] })),
  };
}

function tableOf(words: Record<string, ReturnType<typeof entry>[]>) {
  const sliced = new Map(
    Object.entries(words).map(([w, es]) => [w, es.map(sliceEntry).filter((e): e is IpaEntry => e !== null)]),
  );
  return parseIpa(formatIpa(sliced));
}

const table = tableOf({
  Wohnung: [entry("noun", ["/ˈvoːnʊŋ/"], "feminine")],
  Band: [entry("noun", ["/bant/"], "neuter"), entry("noun", ["/bɛnt/"], "feminine")],
  umfahren: [entry("verb", ["[ʊmˈfaːʁən]"]), entry("verb", ["[ˈʊmfaːʁən]"])],
  übersetzen: [entry("verb", ["/ˌyːbərˈzɛtsən/"]), entry("verb", ["/ˈyːbərˌzɛtsən/"])],
  modern: [entry("verb", ["/ˈmoːdɐn/"]), entry("adj", ["/moˈdɛʁn/"])],
  sein: [entry("verb", [["/zaɪ̯n/", "Germany"], "/saɪ̯n/", ["[saɛ̯n]", "Switzerland"]])],
  Kaffee: [entry("noun", [["/ˈkafe/", "Germany"], ["/kaˈfeː/", "Austria"]], "masculine")],
  anrufen: [entry("verb", ["[ˈʔanʁuːfɱ̩]", "[ˈʔanʁuːfən]", "[-fən]"])],
  Haus: [entry("noun", ["/haʊ̯s/", "[haʊ̯s]", "[ˈhaʊ̯s]"], "neuter")],
  einige: [entry("pron", ["/ˈaɪ̯nɪɡə/"], undefined, true)],
  Essen: [entry("noun", ["/ˈʔɛsn̩/"], "neuter"), entry("noun", ["/falsch/"], "neuter", true)],
  am: [entry("contraction", ["/am/"])],
  stumm: [entry("adj", [])],
  so: [entry("adv", ["/zoː/", ["/zɔ/", "Germany"], "/soː/"])],
  trennen: [entry("verb", ["/ˈtʁɛnən/", ["[ˈtʁɛnː]", "Germany"], ["[ˈtʁɛnɛn]", "Switzerland"]])],
  bringen: [entry("verb", ["/ˈbrɪŋən/", "[bʁɪŋən]", ["[b̥ʁɪŋŋ̍]", "Germany"]])],
  sollen: [entry("verb", ["/ˈzɔlən/", ["[zɔln̩]", "Germany"], "/ˈsɔlɛn/"])],
  Szene: [entry("noun", [["/ˈst͡seːnə/", "standard"], "/ˈseːnə/"], "feminine")],
  Export: [entry("noun", ["/ɛksˈpɔrt/", "[ʔɛksˈpɔʁt]", ["/ˈɛkspɔrt/", "also"]], "masculine")],
  Landschaft: [entry("noun", ["/ˈlantʃaft/", "[ˈlant.ʃaft]", ["[ˈlan.ʃaft]", "also"]], "feminine")],
  Sonnabend: [entry("noun", ["/ˈzɔˌnaːbənt/", ["/ˈzɔnˌʔaːbənt/", "standard"]], "masculine")],
  bisschen: [entry("adv", [["/ˈbɪsçən/", "Germany"]])],
});

const say = (lemma: string, pos: string, article?: string) => pronunciation({ lemma, pos, article }, table);

describe("pronunciation", () => {
  it("finds the only pronunciation", () => {
    expect(say("Wohnung", "noun", "die")).toMatchObject({ status: "exists", ipa: ["/ˈvoːnʊŋ/"] });
  });

  it("is missing when the source has none, for this spelling or part of speech", () => {
    expect(say("stumm", "adjective").status).toBe("missing");
    expect(say("Wohnung", "verb").status).toBe("missing");
    expect(say("Semesterticket", "noun", "das")).toEqual({ status: "missing", ipa: [], all: [] });
  });

  it("chooses a homograph by part of speech", () => {
    expect(say("modern", "adjective").ipa).toEqual(["/moˈdɛʁn/"]);
    expect(say("modern", "verb").ipa).toEqual(["/ˈmoːdɐn/"]);
  });

  it("chooses a noun by its gender", () => {
    expect(say("Band", "noun", "das")).toMatchObject({ status: "exists", ipa: ["/bant/"] });
    expect(say("Band", "noun", "die")).toMatchObject({ status: "exists", ipa: ["/bɛnt/"] });
    // No entry has this gender: all of them stay candidates.
    expect(say("Band", "noun", "der").status).toBe("ambiguous");
  });

  it("does not choose between verbs that differ in stress", () => {
    for (const verb of ["umfahren", "übersetzen"]) {
      expect(say(verb, "verb")).toMatchObject({ status: "ambiguous", kind: "open" });
      expect(say(verb, "verb").ipa).toHaveLength(2);
    }
  });

  it("takes the form the source names as standard and keeps the variants visible", () => {
    expect(say("Kaffee", "noun", "der")).toMatchObject({ status: "ambiguous", kind: "variants", ipa: ["/ˈkafe/"] });
  });

  it("does not let a region tag alone overrule an unlabelled transcription", () => {
    // The tagged line is the right one for "sein" and a reduced or odd one for the others:
    // the tag cannot tell which, so none is chosen.
    const both = (lemma: string, pos: string, article: string | undefined, ipa: string[]) =>
      expect(say(lemma, pos, article)).toMatchObject({ status: "ambiguous", kind: "open", ipa });
    both("sein", "verb", undefined, ["/zaɪ̯n/", "/saɪ̯n/"]);
    both("so", "adverb", undefined, ["/zɔ/", "/zoː/", "/soː/"]);
    both("Szene", "noun", "die", ["/ˈst͡seːnə/", "/ˈseːnə/"]);
    both("sollen", "verb", undefined, ["/ˈzɔlən/", "/ˈsɔlɛn/"]);
  });

  it("takes the full -en over its reduced form, whichever of the two is tagged", () => {
    expect(say("trennen", "verb").ipa).toEqual(["/ˈtʁɛnən/"]);
    expect(say("bringen", "verb").ipa).toEqual(["/ˈbrɪŋən/"]);
  });

  it('counts a line labelled "also" as an equal alternative', () => {
    expect(say("Export", "noun", "der")).toMatchObject({ kind: "open", ipa: ["/ɛksˈpɔrt/", "/ˈɛkspɔrt/"] });
    expect(say("Landschaft", "noun", "die")).toMatchObject({ kind: "open", ipa: ["/ˈlantʃaft/", "[ˈlan.ʃaft]"] });
  });

  it("shows the line tagged standard among equal spellings", () => {
    expect(say("Sonnabend", "noun", "der")).toMatchObject({ status: "exists", ipa: ["/ˈzɔnˌʔaːbənt/"] });
  });

  it("finds a pronoun the source files as an adverb", () => {
    expect(say("bisschen", "pronoun").ipa).toEqual(["/ˈbɪsçən/"]);
  });

  it("does not count another way of writing the same pronunciation", () => {
    // Phonetic beside phonemic, and a syllabic ending beside the full one.
    expect(say("Haus", "noun", "das")).toMatchObject({ status: "ambiguous", ipa: ["/haʊ̯s/"] });
    expect(say("anrufen", "verb")).toMatchObject({ ipa: ["[ˈʔanʁuːfən]"] });
  });

  it("uses an entry that is only a form of a word when nothing else says the spelling", () => {
    expect(say("einige", "pronoun")).toMatchObject({ status: "exists", ipa: ["/ˈaɪ̯nɪɡə/"] });
    expect(say("Essen", "noun", "das").all).toEqual(["/ˈʔɛsn̩/"]);
  });

  it("finds a contraction taught as a preposition", () => {
    expect(say("am", "preposition").ipa).toEqual(["/am/"]);
  });

  it("never shows a string the source does not list", () => {
    const listed = new Set([...table.values()].flatMap((es) => es.flatMap((e) => e.sounds.map((s) => s.ipa))));
    for (const [lemma, entries] of table) {
      for (const e of entries) {
        const found = say(lemma, e.pos === "adj" ? "adjective" : e.pos);
        for (const ipa of [...found.ipa, ...found.all]) expect(listed).toContain(ipa);
      }
    }
  });
});

describe("the table the app reads", () => {
  it("holds a gender only where it changes the answer", () => {
    const rows = formatShown(table).split("\n");
    expect(rows).toContain("Wohnung\tnoun\t/ˈvoːnʊŋ/");
    expect(rows).toContain("so\tadjective,adverb,pronoun,particle\t/zoː/");
    expect(rows).toContain("Band\tnoun\t/bant/");
    expect(rows).toContain("Band\tnoun:die\t/bɛnt/");
    expect(rows.filter((row) => row.startsWith("Band\tnoun:das"))).toEqual([]);
  });

  it("is the one the rules give: run `node scripts/choose-ipa.mjs` after changing them", () => {
    const file = path.resolve(import.meta.dirname, "../../data/lemma/de-ipa-shown.tsv");
    expect(readFileSync(file, "utf8") === formatShown(loadIpaTable())).toBe(true);
  });
});

// The real table: these are the cards a reviewer found wrong or worth holding.
describe("what a card shows", () => {
  const real = loadIpaTable();
  const card = (lemma: string, pos: string, article?: string) => shownIpa({ lemma, pos, article }, real);

  it("is one line where the lines differ in sounds", () => {
    expect(card("und", "conjunction")).toEqual(["/ʊnt/"]);
    expect(card("ein", "article")).toEqual(["/aɪ̯n/"]);
    expect(card("haben", "verb")).toEqual(["/ˈhaːbən/"]);
    expect(card("Eis", "noun", "das")).toEqual(["/aɪ̯s/"]);
    expect(card("wichtig", "adjective")).toEqual(["/ˈvɪçtɪç/"]);
    expect(card("Interesse", "noun", "das")).toHaveLength(1);
  });

  it("is the picked line where the first one would mislead", () => {
    expect(card("so", "adverb")).toEqual(["/zoː/"]);
    expect(card("durch", "preposition")).toEqual(["/dʊʁç/"]);
    expect(card("untersagen", "verb")).toEqual(["[ʔʊntɐˈzaːɡən]"]);
    expect(card("wiederholen", "verb")).toEqual(["/ˌviːdɐˈhoːlən/"]);
  });

  it("is two where the source leaves the stress open", () => {
    expect(card("dazu", "adverb")).toEqual(["/daˈtsuː/", "/ˈdaːtsuː/"]);
  });

  it("never picks a line the source does not list", () => {
    for (const [lemma, { ipa, why }] of Object.entries(SHOWN_INSTEAD)) {
      const listed = (real.get(lemma) ?? []).flatMap((e) => e.sounds.map((s) => s.ipa));
      expect(listed, lemma).toContain(ipa);
      expect(why).not.toBe("");
    }
  });
});

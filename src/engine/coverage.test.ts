// @vitest-environment node
// Node, because the parity test reads the real tables through the script's file loader.
import { describe, expect, it } from "vitest";
import type { VocabularyItem } from "../content/types";
import examples from "../../schemas/examples/leveled-text.valid.jsonl?raw";
import { coverage as scriptCoverage, loadLemmaData } from "../../scripts/lib/lemma.mjs";
import { checkCoverage, isShowable, MIN_KNOWN_SHARE, type CoverageTables } from "./coverage";

// A tiny table in the shape of data/lemma/, so the rule tests need no data files.
const lemma = (...pos: string[]) => ({ pos });
const tables: CoverageTables = {
  lemmas: new Map([
    ["der", lemma("article")],
    ["ich", lemma("pron")],
    ["sein", lemma("det", "verb")],
    ["sie", lemma("pron")],
    ["Sie", lemma("pron")],
    ["gehen", lemma("verb")],
    ["hören", lemma("verb")],
    ["gehören", lemma("verb")],
    ["rufen", lemma("verb")],
    ["an", lemma("prep")],
    ["anrufen", lemma("verb")],
    ["ansein", lemma("verb")],
    ["auf", lemma("prep")],
    ["aufstehen", lemma("verb")],
    ["stehen", lemma("verb")],
    ["auseinandersetzen", lemma("verb")],
    ["setzen", lemma("verb")],
    ["zumachen", lemma("verb")],
    ["da", lemma("adv")],
    ["Ticket", lemma("noun")],
    ["Arm", lemma("noun")],
    ["arm", lemma("adj")],
    ["E-Mail", lemma("noun")],
    ["Haus", lemma("noun")],
    ["Karte", lemma("noun")],
    ["Jemand", lemma("pron")],
  ]),
  forms: new Map([
    ["die", ["der"]],
    ["das", ["der"]],
    ["seine", ["sein"]],
    ["ist", ["sein"]],
    ["ging", ["gehen"]],
    ["rufe", ["rufen"]],
    ["stehe", ["stehen"]],
    ["gehört", ["gehören", "hören"]],
    ["Sie", ["Sie"]],
    ["Arme", ["Arm"]],
    ["arme", ["arm"]],
  ]),
};

const check = (text: string, ...known: string[]) => checkCoverage(text, new Set(known), tables);

describe("checkCoverage", () => {
  it("counts tokens whose base word is known and lists the others with their count", () => {
    expect(check("Ich ging. Ich ging da!", "ich")).toEqual({
      knownShare: 2 / 5,
      tokenCount: 5,
      unknown: [
        { lemma: "gehen", count: 2 },
        { lemma: "da", count: 1 },
      ],
      names: [],
    });
  });

  it("does not count numbers or punctuation", () => {
    expect(check("Ich, ich – 24 (2023) ___ ich?", "ich")).toEqual({ knownShare: 1, tokenCount: 3, unknown: [], names: [] });
  });

  it("keeps a hyphenated word as one token", () => {
    expect(check("E-Mail")).toEqual({ knownShare: 0, tokenCount: 1, unknown: [{ lemma: "E-Mail", count: 1 }], names: [] });
  });

  it("counts closed-class words like any other word", () => {
    expect(check("Die ist da.", "sein", "da").unknown).toEqual([{ lemma: "der", count: 1 }]);
    expect(check("Die ist da.", "der", "sein", "da").knownShare).toBe(1);
  });

  it("needs every plausible base word of a form the sentence does not settle", () => {
    expect(check("ich habe gehört", "ich", "gehören").unknown.map((u) => u.lemma)).toContain("hören");
    expect(check("ich habe gehört", "ich", "hören").unknown.map((u) => u.lemma)).toContain("gehören");
    expect(check("ich habe gehört", "ich", "hören", "gehören").unknown.map((u) => u.lemma)).not.toContain("hören");
    // Without a helper verb it is the finite form of "gehören": "hören" changes the start.
    expect(check("ich gehört", "ich", "gehören").knownShare).toBe(1);
  });

  it("counts 'sein' as verb or possessive alike", () => {
    expect(check("sein ist seine", "sein").knownShare).toBe(1);
  });

  it("counts 'Sie' as known when either 'Sie' or 'sie' is known", () => {
    for (const known of ["Sie", "sie"]) {
      expect(check("Sie ging. Ging Sie?", "gehen", known).knownShare).toBe(1);
    }
  });

  it("tries the lower-case spelling of a capitalised form only at the start of a sentence", () => {
    expect(check("Arme", "arm").knownShare).toBe(1);
    expect(check("ich Arme", "ich", "arm").unknown).toEqual([{ lemma: "Arm", count: 1 }]);
  });

  it("joins a separable verb with a prefix later in the same sentence only", () => {
    const known = ["ich", "der", "anrufen"];
    expect(check("Ich rufe die an.", ...known)).toMatchObject({ knownShare: 1, tokenCount: 3 });
    expect(check("Ich rufe die. An!", ...known).unknown.map((u) => u.lemma)).toEqual(["rufen", "an"]);
  });

  it.each([".", "!", "?", ":", ";", "…", "\n"])("does not join a verb to a prefix across %j", (end) => {
    const known = ["ich", "der", "da", "anrufen"];
    expect(check(`Ich rufe die${end} da an`, ...known).unknown.map((u) => u.lemma)).toEqual(["rufen", "an"]);
  });

  const unknownOf = (text: string, ...known: string[]) => check(text, ...known).unknown.map((u) => u.lemma);

  it("counts a split verb once, as the joined verb, not the bare one", () => {
    expect(check("Ich rufe die an.", "ich", "der", "rufen", "an")).toMatchObject({
      tokenCount: 3,
      unknown: [{ lemma: "anrufen", count: 1 }],
    });
  });

  it.each([
    "Ich stehe auf und gehe.",
    "Ich stehe da auf, da ging ich.",
    "Ich stehe auf als Arm.",
    "da und ich stehe auf",
  ])("finds the prefix at the end of its clause in %j", (text) => {
    expect(unknownOf(text, "ich", "stehen", "auf")).toContain("aufstehen");
  });

  it.each([
    ["Ich stehe auf da.", "a word after it"],
    ["Ich stehe, ich ging auf.", "another clause"],
    ["Ich stehe und ging auf.", "another clause without a comma"],
    ["Ich stehe auf und auf da.", "two joined prepositions"],
    ["da Stehe ich auf", "a capital inside the sentence"],
  ])("creates no split verb in %j: %s", (text) => {
    expect(unknownOf(text, "ich", "stehen", "auf", "gehen", "da")).not.toContain("aufstehen");
  });

  it("joins a verb the tables lack when the learner knows it", () => {
    expect(check("Ich rufe weg", "ich", "wegrufen").knownShare).toBe(1);
  });

  it("does not take the possessive for a verb", () => {
    expect(unknownOf("Sein rufe an", "sein", "an")).toEqual(["anrufen"]);
  });

  it("knows auseinander as a prefix and zu inside a verb", () => {
    expect(unknownOf("Ich setzen auseinander", "ich")).toEqual(["auseinandersetzen"]);
    expect(unknownOf("zuzumachen")).toEqual(["zumachen"]);
    expect(unknownOf("zuzustehen")).toEqual(["zustehen"]);
    expect(unknownOf("zuzublau")).toEqual(["zuzublau"]);
  });

  it("does not join a verb to a prefix that stands before it", () => {
    expect(check("da an ich rufe", "da", "an", "ich", "anrufen").unknown).toEqual([{ lemma: "rufen", count: 1 }]);
  });

  it("counts a known word the tables lack, even a capitalised one", () => {
    expect(check("Krause", "Krause")).toEqual({ knownShare: 1, tokenCount: 1, unknown: [], names: [] });
  });

  it("counts a lower-case word no table knows", () => {
    expect(check("ich blubb", "ich").unknown).toEqual([{ lemma: "blubb", count: 1 }]);
  });

  it("accepts an inflected form of a taught word the tables lack", () => {
    // The whole result: a dropped word would leave the share at 1 but not the count at 2.
    expect(check("die Mietvertrags", "der", "Mietvertrag")).toEqual({ knownShare: 1, tokenCount: 2, unknown: [], names: [] });
  });

  it("leaves names out of the count but not untaught compounds", () => {
    expect(check("ich Krause Semesterticket", "ich")).toEqual({
      knownShare: 0.5,
      tokenCount: 2,
      unknown: [{ lemma: "Semesterticket", count: 1 }],
      names: ["Krause"],
    });
  });

  it("lists every word it left out as a name", () => {
    expect(check("Mensaamt, ich. Kautionsgeld, Mensaamt!", "ich").names).toEqual(["Mensaamt", "Kautionsgeld", "Mensaamt"]);
  });

  it("counts a skipped word that was not declared a name as unknown, when names are declared", () => {
    expect(checkCoverage("ich Krause Mensaamt", new Set(["ich"]), tables, new Set(["Krause"]))).toEqual({
      knownShare: 0.5,
      tokenCount: 2,
      unknown: [{ lemma: "Mensaamt", count: 1 }],
      names: ["Krause"],
    });
  });

  it.each([
    ["Uniticket", 1], // 3 letters before the noun
    ["Exticket", 0], // 2 letters before it
    ["Buskarte", 1], // noun of 5 letters
    ["Gasthaus", 0], // noun of 4 letters
    ["Irgendjemand", 0], // ends in a lemma that is no noun
  ])("takes %s for a compound only if it ends in a long enough noun (%i)", (word, counted) => {
    expect(check(word).tokenCount).toBe(counted);
  });

  it("reports nothing as known when there is no word to judge", () => {
    for (const text of ["", "24. !", "Krause."]) {
      expect(check(text, "ich")).toMatchObject({ knownShare: 0, tokenCount: 0, unknown: [] });
    }
  });
});

describe("isShowable", () => {
  const share = (known: number, unknown: number) => check("ich ".repeat(known) + "da ".repeat(unknown), "ich");

  it("shows a text only at 95% known words or more", () => {
    expect(MIN_KNOWN_SHARE).toBe(0.95);
    expect(isShowable(share(19, 1))).toBe(true);
    expect(isShowable(share(20, 0))).toBe(true);
    expect(isShowable(share(18, 1))).toBe(false); // 94.7%
    expect(isShowable(share(189, 11))).toBe(false); // 94.5%
  });

  it("does not show an empty text", () => {
    expect(isShowable(check(""))).toBe(false);
  });
});

describe("parity with scripts/lib/lemma.mjs", () => {
  const data = loadLemmaData();
  const texts = examples
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as { id: string; text: string });
  // Different amounts of vocabulary, so both the known and the unknown paths are compared.
  const knownSets = [0, 100, 1000].map(
    (top) => new Set([...data.lemmas].filter(([, e]) => e.rank <= top).map(([word]) => word)),
  );

  // The words not counted as known (skipped names included), the same in the app and the scripts.
  const unknownInBoth = (text: string, known: string[], small: CoverageTables) => {
    const set = new Set(known);
    const engine = checkCoverage(text, set, small);
    const unknown = engine.unknown.flatMap((u) => Array<string>(u.count).fill(u.lemma));
    const script = scriptCoverage(text, set, small as unknown as Parameters<typeof scriptCoverage>[2]);
    expect([...script.unknown].sort()).toEqual([...unknown].sort());
    expect(script.names).toEqual(engine.names);
    return [...unknown, ...engine.names];
  };
  const table = (lemmas: Record<string, string[]>, forms: Record<string, string[]> = {}): CoverageTables => ({
    lemmas: new Map(Object.entries(lemmas).map(([word, pos]) => [word, { pos }])),
    forms: new Map(Object.entries(forms)),
  });

  it.each(["article", "det", "pron", "prep", "postp", "conj", "particle", "contraction", "intj"])(
    "puts no ending on a known word of class %s, in both",
    (pos) => {
      expect(unknownInBoth("oben", ["ob"], table({ ob: [pos] }))).toEqual(["oben"]);
    },
  );

  it.each(["noun", "verb", "adj"])("still accepts an ending on a known word of class %s, in both", (pos) => {
    expect(unknownInBoth("Tests", ["Test"], table({ Test: [pos] }))).toEqual([]);
  });

  it("puts no ending on a word that has a closed and an open class, in both", () => {
    expect(unknownInBoth("seiner", ["sein"], table({ sein: ["det", "verb"] }))).toEqual(["seiner"]);
  });

  it("puts no ending on a word the tables file elsewhere, in both", () => {
    const small = table({ Politik: ["noun"], Politiker: ["noun"] }, { Politikern: ["Politiker"] });
    expect(unknownInBoth("die Politiker Politikern", ["die", "Politik"], small)).toEqual(["Politiker", "Politiker"]);
  });

  it("takes a base word for itself, not for the verb it is also a form of, in both", () => {
    const small = table({ schon: ["adv"], schonen: ["verb"] }, { schon: ["schon", "schonen"], schone: ["schonen"] });
    expect(unknownInBoth("schone", ["schon"], small)).toEqual(["schonen"]);
  });

  it("accepts an ending when the tables file both words under one base word, in both", () => {
    const small = table({ lehren: ["verb"] }, { Lehrer: ["lehren"], Lehrern: ["lehren"] });
    expect(unknownInBoth("den Lehrern", ["den", "Lehrer"], small)).toEqual([]);
  });

  it("accepts an ending on a known word the tables file elsewhere if the longer word is in none, in both", () => {
    const small = table({ lehren: ["verb"] }, { Lehrer: ["lehren"] });
    expect(unknownInBoth("des Lehrers", ["des", "Lehrer"], small)).toEqual([]);
  });

  it("puts no ending on a known form if the longer word is filed under another base, in both", () => {
    const small = table({ jung: ["adj"], Junges: ["noun"] }, { Junge: ["jung"] });
    expect(unknownInBoth("Junges", ["Junge"], small)).toEqual(["Junges"]);
  });

  it("accepts an ending on a known word that is nowhere in the tables, in both", () => {
    const small = table({ Hausaufgaben: ["noun"] });
    expect(unknownInBoth("Hausaufgaben", ["Hausaufgabe"], small)).toEqual([]);
  });

  const split = table(
    { etliche: ["pron"], etlich: ["adj"], leise: ["adj"], leis: ["adj"] },
    { etlichen: ["etlich"], etliches: ["etlich"], leisen: ["leis"] },
  );

  it("counts the forms of a determiner or pronoun that are filed without its -e, in both", () => {
    expect(unknownInBoth("Etlichen und etliches", ["etliche", "und"], split)).toEqual([]);
  });

  it.each([
    ["the bare stem", "Etlich", "etliche", "etlich"],
    ["a form, when the word in -e is no determiner or pronoun", "leisen", "leise", "leis"],
  ])("does not count %s that way, in both", (_, token, known, unknown) => {
    expect(unknownInBoth(token, [known], split)).toEqual([unknown]);
  });

  it("does not take the words of #140 for known ones through an ending, in both", () => {
    const known = ["Politik", "Besuch", "Bad", "mal", "Wand", "schon", "etwa"];
    const text = "ich Politiker Besucher Baden malen Wandern schone etwas";
    expect(unknownInBoth(text, [...known, "ich"], data)).toHaveLength(7);
  });

  it("knows real forms the tables file under another word, in both", () => {
    const known = ["Lehrer", "Teilnehmer", "Vorsitzende", "motiviert", "Hausaufgabe", "WG", "etliche"];
    const text = "Lehrern Lehrers Teilnehmern Vorsitzenden motivierte Hausaufgaben WGs etlichen etliches";
    expect(unknownInBoth(text, known, data)).toEqual([]);
  });

  it("puts no ending on a closed-class word, in both", () => {
    const known = new Set(["sich", "ob", "weil", "es"]);
    const text = "ich sicher oben weile esse";

    expect(checkCoverage(text, known, data)).toMatchObject({ tokenCount: 5, knownShare: 0 });
    expect(scriptCoverage(text, known, data)).toMatchObject({ tokens: 5, knownTokens: 0 });
  });

  it("still knows the inflected forms of known nouns, verbs and adjectives, in both", () => {
    const known = new Set(["Haus", "Frage", "gehen", "arbeiten", "schön", "klein"]);
    const text = "Häuser Fragen ging gegangen arbeitet schöne kleinen";

    expect(checkCoverage(text, known, data)).toMatchObject({ tokenCount: 7, knownShare: 1 });
    expect(scriptCoverage(text, known, data)).toMatchObject({ tokens: 7, knownTokens: 7 });
  });

  it("reports the same unknown lemmas on the example texts", () => {
    expect(texts.length).toBeGreaterThan(0);
    for (const { id, text } of texts) {
      for (const known of knownSets) {
        const script = scriptCoverage(text, known, data);
        const engine = checkCoverage(text, known, data);
        const unknown = engine.unknown.flatMap((u) => Array<string>(u.count).fill(u.lemma));
        expect(unknown.sort(), id).toEqual([...script.unknown].sort());
        expect(engine.tokenCount, id).toBe(script.tokens);
        expect(engine.names, id).toEqual(script.names);
      }
    }
  });
});

// Classes of sentences for the split-verb rule, on the real tables. Each runs through both copies.
// Sentences for testing only, not checked by a teacher.
const SPLIT: [string, string][] = [
  // Two base words for one form.
  ["Wir legen den Bericht vor.", "vorlegen"],
  ["Wir stellen einen Tisch auf.", "aufstellen"],
  ["Sie führt den Plan aus.", "ausführen"],
  ["Sie führt darauf zurück.", "zurückführen"],
  // Over und, oder and commas.
  ["Ich räume die Küche und das Bad auf.", "aufräumen"],
  ["Er lädt Anna und Paul ein.", "einladen"],
  ["Er lädt Freunde, Nachbarn und Kollegen ein.", "einladen"],
  ["Ich rufe dich und deine Mutter an.", "anrufen"],
  ["Sie steht um sechs oder sieben auf.", "aufstehen"],
  ["Ruf doch Mama und Papa an.", "anrufen"],
  ["Er kocht und räumt auf.", "aufräumen"],
  ["Er steht, wie er sagt, früh auf.", "aufstehen"],
  ["Ich rufe den Mann, der dort wohnt, an.", "anrufen"],
  ["Ich stehe früh auf und gehe.", "aufstehen"],
  ["Er sieht besser aus als ich.", "aussehen"],
  ["Der See fror zu.", "zufrieren"],
  // usw. and etc. end no sentence before a small letter.
  ["Er lädt Anna, Paul usw. ein.", "einladen"],
  ["Er lädt Anna, Paul etc. ein.", "einladen"],
  ["Er ruft am 3. Advent an.", "anrufen"],
  ["Er fängt nach dem 2. Weltkrieg an.", "anfangen"],
  ["Er ruft zum 3. Mal an.", "anrufen"],
  // Dates, times and abbreviations.
  ["Ich stehe um 6.30 Uhr auf.", "aufstehen"],
  ["Ich fange am 3. Mai an.", "anfangen"],
  ["Dr. Weber ruft an.", "anrufen"],
  ["Ich kaufe z. B. im Laden ein.", "einkaufen"],
  ["Ich bin 25. Er ruft an.", "anrufen"],
  ["Ich rufe ___ an.", "anrufen"],
  ["Das Geschäft macht um neun auf und um sechs zu.", "aufmachen"],
  // Prefixes the curriculum's verbs need.
  ["Sie führt die Arbeit durch.", "durchführen"],
  ["Er stellt den Plan dar.", "darstellen"],
  ["Der Arm tut weh.", "wehtun"],
  ["Er setzt die Arbeit fort.", "fortsetzen"],
  ["Ich stimme zu.", "zustimmen"],
  ["Er stimmt zu.", "zustimmen"],
];
// The verb that must not come out of these.
const NOT_SPLIT: [string, string][] = [
  ["Ich komme, weil er anruft.", "ankommen"],
  ["Ich gehe vor und nach der Arbeit.", "vorgehen"],
  ["Ich rufe dich, er ist auf.", "aufrufen"],
  ["Ich rufe dich und er schläft auf.", "aufrufen"],
  ["Ich rufe an und Paul auf.", "aufrufen"],
  ["Die Bilder sehen gut aus.", "ausbilden"],
  ["Ich fahre mit ___ Fahrrad.", "mitfahren"],
  ["Ich rufe um 6. Mal sehen, er ist an.", "anrufen"],
  ["Er ruft um 6. Mal geht er an.", "anrufen"],
  ["Um 6. Mal sehen, er ist an.", "ansehen"],
  ["Ich lege das Buch auf ___ Tisch.", "auflegen"],
  ["Ich gehe ins Bett, Licht aus!", "ausgehen"],
  ["Wir stellen einen Tisch auf.", "aufstehen"],
  ["Wir legen den Bericht vor.", "vorliegen"],
  ["Ich räume vor und nach der Arbeit auf.", "vorräumen"],
  ["Er ruft um 5. Dann geht er an.", "anrufen"],
  ["Ich sehe das von hier aus.", "aussehen"],
  ["Er kommt von der Uni aus.", "auskommen"],
  ["Er arbeitet von zu Hause aus.", "ausarbeiten"],
  ["Es geht nach wie vor.", "vorgehen"],
  ["Er geht ab und zu.", "zugehen"],
  ["Ich rufe dich an um acht.", "anrufen"],
  ["Ich rufe an, er ist auf.", "aufrufen"],
  ["Ich rufe und du gehst an.", "anrufen"],
  ["Sein Hund ist an.", "ansein"],
  ["Er kocht und räumt schnell das Bad auf.", "aufkochen"],
  ["Er bessert das und räumt auf.", "aufbessern"],
];

describe("forms with several base words", () => {
  const data = loadLemmaData();
  // [sentence, word, base words the learner knows, counted as known]. Not checked by a teacher.
  const cases: [string, string, string[], boolean][] = [
    ["Die Studierende lernt.", "Studierende", ["Studierender"], true],
    ["Wir legen das da.", "legen", ["legen"], true],
    ["Wir legen das da.", "legen", ["liegen"], false],
    ["Er hat es gehört.", "gehört", ["hören"], false],
    ["Er hat es gehört.", "gehört", ["hören", "gehören"], true],
    ["Das gehört mir.", "gehört", ["gehören"], true],
    ["Das gehört mir.", "gehört", ["hören"], false],
    ["Am Montag.", "Am", ["an"], true],
    ["Er sieht darauf.", "darauf", ["darauf"], true],
    ["Er hat geändert.", "geändert", ["ändern"], true],
    ["Das ist der Minister.", "Minister", ["Minister"], true],
    ["Ich weiß es.", "weiß", ["wissen"], true],
    ["Ich weiß es.", "weiß", ["weiß"], false],
    ["Er hat es.", "hat", ["haben"], true],
    ["Ich habe einen Hund.", "einen", ["ein"], true],
    ["Sie kommt.", "Sie", ["Sie"], true],
  ];

  it.each(cases)("%j: %s with %j known is %s, in both copies", (text, word, lemmas, counted) => {
    const known = new Set(lemmas);
    const seen: boolean[] = [];
    const index = text.match(/\p{L}+/gu)!.indexOf(word);
    let at = 0;
    const app = checkCoverage(text, known, data, undefined, (w) => at++ === index && seen.push(w.known));
    expect(seen).toEqual([counted]);
    const script = scriptCoverage(text, known, data);
    expect(app.unknown.flatMap((u) => Array<string>(u.count).fill(u.lemma)).sort()).toEqual([...script.unknown].sort());
  });
});

describe("forms of the taught words", () => {
  const data = loadLemmaData();
  const specs = import.meta.glob<{ default: { vocabulary: VocabularyItem[] } }>("../../curriculum/[AB]*.json", { eager: true });
  const vocabulary = Object.values(specs).flatMap((spec) => spec.default.vocabulary);
  const bare = (item: VocabularyItem) => item.lemma.replace(/^sich /, "");
  const unknownOf = (text: string, lemma: string) =>
    checkCoverage(text, new Set([lemma, "ich", "er", "es", "der", "haben", "sein", "sich", "da"]), data).unknown.map((u) => u.lemma);

  it("counts every noun plural when the noun is known", () => {
    const plurals = vocabulary.filter((v) => v.pos === "noun" && v.plural);
    expect(plurals.length).toBeGreaterThan(600);
    // Left over: a plural the tables file under another word, or lack. None counted before either.
    const left = plurals.filter((v) => v.pos === "noun" && unknownOf(`Die ${v.plural} sind da.`, v.lemma).length > 0);
    expect(left.length).toBeLessThanOrEqual(12);
  });

  // The verbs named here share the form with a second verb, so both have to be known.
  it.each([
    ["partizip2", ["hören", "raten", "loben", "gehören", "geraten", "gelangen", "gewähren", "gefallen"]],
    ["present3sg", ["gefallen", "gelangen"]],
  ] as const)("counts the %s of every verb when the verb is known, but for the named ones", (field, named) => {
    const left = vocabulary.flatMap((v) => {
      if (v.pos !== "verb") return [];
      const form = v.verb[field].replace(/^(hat|ist) /, "");
      const text = field === "partizip2" ? `Er hat es ${form}.` : `Er ${form}.`;
      return unknownOf(text, bare(v)).length > 0 ? [bare(v)] : [];
    });
    // The rest of the list did not count before either (a form the tables lack).
    expect(left.filter((l) => !named.includes(l as never)).length).toBeLessThanOrEqual(13);
  });

  it.each([
    ["Ich hoffe, Du kommst.", ["ich", "hoffen", "du", "kommen"]],
    ["Ich rufe Dich an.", ["ich", "du", "anrufen"]],
    ["Ich habe mich entschieden.", ["ich", "haben", "entscheiden"]],
    ["Er hat das überlegt.", ["er", "haben", "der", "überlegen"]],
    ["Er hat die Frage wiederholt.", ["er", "haben", "der", "Frage", "wiederholen"]],
    ["Aufgabe A und B und L.", ["Aufgabe", "und"]],
    ["Das Schreiben ist da.", ["der", "schreiben", "sein", "da"]],
    ["Ich zahle damit.", ["ich", "zahlen", "mit"]],
    ["Das gefällt mir.", ["der", "gefallen", "ich"]],
    ["Ich bin fertig.", ["ich", "sein", "fertig"]],
    ["Er fällt.", ["er", "fallen"]],
  ])("counts every word of %j", (text, known) => {
    expect(checkCoverage(text, new Set(known), data).unknown).toEqual([]);
    expect(scriptCoverage(text, new Set(known), data).unknown).toEqual([]);
  });
});

describe("split verbs on the real tables", () => {
  const data = loadLemmaData();
  const unknownOf = (text: string, known: string[]) => checkCoverage(text, new Set(known), data);

  it.each(SPLIT)("reads %j as %s", (text, verb) => {
    // Unknown, it is listed as that verb, or as its other reading; known, it is not listed.
    const all: string[] = [];
    checkCoverage(text, new Set([verb]), data, undefined, (w) => w.known && all.push(w.lemma!));
    expect(all).toContain(verb);
  });

  it.each(NOT_SPLIT)("does not read %j as %s", (text, verb) => {
    const seen: string[] = [];
    checkCoverage(text, new Set([verb]), data, undefined, (w) => w.lemma && seen.push(w.lemma));
    expect(seen).not.toContain(verb);
  });

  it.each([...SPLIT, ...NOT_SPLIT])("gives the same result in both copies for %j", (text, verb) => {
    const bareKnown = [...text.matchAll(/\p{L}+/gu)].flatMap(([w]) => data.forms.get(w.toLowerCase()) ?? [w]);
    for (const known of [[], [verb], bareKnown]) {
      const app = unknownOf(text, known);
      const script = scriptCoverage(text, new Set(known), data);
      expect(app.tokenCount).toBe(script.tokens);
      expect(app.unknown.flatMap((u) => Array<string>(u.count).fill(u.lemma)).sort()).toEqual([...script.unknown].sort());
    }
  });
});

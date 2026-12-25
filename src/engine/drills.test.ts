import type { ErrorEntry } from "../ports/error-log";
import { describe, expect, it } from "vitest";
import { getSublevel, listSublevels } from "../content/curriculum";
import type { Drill, GrammarPoint } from "../content/types";
import { createFixedClock } from "../test/fakes/clock";
import { checkDrill, drillSet, grammarForLesson, type PointDrill, isLoggedToday } from "./drills";

const a22 = getSublevel("A2.2");
const weil = a22.grammar.find((p) => p.id === "g-subordinate-weil")!;
const clock = createFixedClock();
const seeds = Array.from({ length: 50 }, (_, i) => i);

function fakePoint(id: string, order: number, drills: number, prerequisites: string[] = []): GrammarPoint {
  return {
    ...weil,
    id,
    order,
    prerequisites,
    drills: Array.from({ length: drills }, (_, i): Drill => ({ type: "complete", prompt: `${id} ${i}`, answers: ["x"] })),
  };
}

const drillWith = (answers: string[], type: Drill["type"] = "transform"): PointDrill => ({
  type,
  prompt: "?",
  answers,
  grammarPointId: "g-subordinate-weil",
  sublevelId: "A2.2",
  errorTags: ["word-order", "punctuation"],
});

const verdict = (answers: string[], answer: string) => checkDrill(drillWith(answers), answer, clock).verdict;

describe("grammarForLesson", () => {
  it("starts A2.2 with weil, whose prerequisites come from earlier sublevels", () => {
    expect(grammarForLesson(a22, [])?.id).toBe("g-subordinate-weil");
  });

  it("goes on in `order`, not in file order, past introduced points", () => {
    const sublevel = { ...a22, grammar: [fakePoint("c", 3, 0), fakePoint("a", 1, 0), fakePoint("b", 2, 0)] };
    expect(grammarForLesson(sublevel, [])?.id).toBe("a");
    expect(grammarForLesson(sublevel, ["a"])?.id).toBe("b");
  });

  it("waits for a prerequisite of the same sublevel", () => {
    const sublevel = { ...a22, grammar: [fakePoint("a", 1, 0, ["b"]), fakePoint("b", 2, 0)] };
    expect(grammarForLesson(sublevel, [])?.id).toBe("b");
    expect(grammarForLesson(sublevel, ["b"])?.id).toBe("a");
  });

  it("returns nothing when every point is introduced", () => {
    expect(grammarForLesson(a22, a22.grammar.map((p) => p.id))).toBeUndefined();
  });
});

describe("drillSet", () => {
  const today = fakePoint("today", 3, 8);
  const earlier = [fakePoint("e1", 1, 8), fakePoint("e2", 2, 8)];
  const isEarlier = (d: PointDrill) => d.grammarPointId !== "today";

  it("has all of today's drills in content order and 4 from earlier points", () => {
    const set = drillSet(today, earlier, 7);
    expect(set.filter((d) => !isEarlier(d)).map((d) => d.prompt)).toEqual(today.drills!.map((d) => d.prompt));
    expect(set.filter(isEarlier)).toHaveLength(4);
    expect(new Set(set.map((d) => d.prompt)).size).toBe(12);
  });

  it("adds no more than 4, also when there is room for more", () => {
    expect(drillSet(fakePoint("today", 3, 6), earlier, 7)).toHaveLength(10);
  });

  it("does not always take an earlier point's first drills", () => {
    const used = new Set(seeds.flatMap((seed) => drillSet(today, earlier, seed).filter(isEarlier).map((d) => d.prompt)));
    expect(used.size).toBe(16);
  });

  it("takes from each earlier point in turn", () => {
    for (const seed of seeds) {
      const from = drillSet(today, earlier, seed).filter(isEarlier).map((d) => d.grammarPointId);
      expect(from.sort()).toEqual(["e1", "e1", "e2", "e2"]);
    }
  });

  it("interleaves: starts with today's point and never puts two earlier drills together", () => {
    for (const seed of seeds) {
      const set = drillSet(today, earlier, seed);
      expect(isEarlier(set[0]!)).toBe(false);
      expect(set.some((d, i) => i > 0 && isEarlier(d) && isEarlier(set[i - 1]!))).toBe(false);
    }
  });

  it("gives the same set for the same seed, and another for another seed", () => {
    expect(drillSet(today, earlier, 5)).toEqual(drillSet(today, earlier, 5));
    const sets = new Set(seeds.map((seed) => JSON.stringify(drillSet(today, earlier, seed))));
    expect(sets.size).toBeGreaterThan(40);
  });

  it("never goes over 12", () => {
    expect(drillSet(fakePoint("today", 3, 10), earlier, 1)).toHaveLength(12);
    expect(drillSet(fakePoint("today", 3, 14), earlier, 1)).toHaveLength(12);
  });

  it("does not count today's point as an earlier one", () => {
    expect(drillSet(today, [today], 1)).toHaveLength(8);
  });

  it("tags each drill with the point it came from", () => {
    expect(drillSet(weil, [], 1)[0]).toMatchObject({ grammarPointId: weil.id, errorTags: ["word-order", "punctuation"] });

    const old = { ...fakePoint("e1", 1, 8), sublevel: "A2.1" as const, errorTags: undefined };
    const added = drillSet(today, [old], 1).find(isEarlier);
    expect(added).toMatchObject({ grammarPointId: "e1", sublevelId: "A2.1", errorTags: [] });
  });

  it("gives 8 to 12 drills for every A2.2 point after the ones before it", () => {
    a22.grammar.forEach((point, i) => {
      const set = drillSet(point, a22.grammar.slice(0, i), i);
      expect(set.length).toBeGreaterThanOrEqual(8);
      expect(set.length).toBeLessThanOrEqual(12);
    });
  });
});

describe("checkDrill", () => {
  const answers = ["Ich bleibe zu Hause, weil ich krank bin.", "Weil ich krank bin, bleibe ich zu Hause."];

  it("accepts any listed answer after normalisation", () => {
    expect(verdict(answers, answers[0]!)).toBe("correct");
    expect(verdict(answers, "  Weil ich krank bin,  bleibe ich zu Hause ")).toBe("correct");
    expect(checkDrill(drillWith(answers), answers[1]!, clock)).toEqual({ verdict: "correct", preferred: answers[0] });
  });

  it("calls a difference in capitals or punctuation only near", () => {
    expect(verdict(answers, "ich bleibe zu Hause, weil ich krank bin")).toBe("near");
    expect(verdict(answers, "Ich bleibe zu Hause weil ich krank bin!")).toBe("near");
    expect(verdict(["Wo wohnst du?"], "Wo wohnst du")).toBe("near");
    expect(checkDrill(drillWith(answers), "weil ich krank bin, bleibe ich zu hause", clock)).toEqual({
      verdict: "near",
      preferred: answers[0],
    });
  });

  it("returns an error-log entry for a wrong answer", () => {
    expect(checkDrill(drillWith(answers), "Ich bleibe zu Hause, weil ich bin krank.", clock)).toEqual({
      verdict: "wrong",
      preferred: answers[0],
      error: {
        at: "2026-01-15T09:00:00.000Z",
        source: "drill",
        sublevelId: "A2.2",
        grammarPointId: "g-subordinate-weil",
        tags: ["word-order", "punctuation"],
        wrong: "Ich bleibe zu Hause, weil ich bin krank.",
        right: answers[0],
      },
    });
  });

  it("counts the prompt typed back as wrong, also when only commas or capitals are missing", () => {
    const drill = { ...drillWith(["Ich frage, um zu lernen."]), prompt: "Ich frage um zu lernen." };
    expect(checkDrill(drill, "  Ich frage um zu lernen ", clock)).toMatchObject({
      verdict: "wrong",
      error: { tags: ["word-order", "punctuation"], right: "Ich frage, um zu lernen." },
    });
  });

  it("accepts the prompt when it is itself a listed answer", () => {
    expect(checkDrill({ ...drillWith(["Ja."]), prompt: "Ja." }, "Ja", clock).verdict).toBe("correct");
  });

  it("does not forgive spelling, joined words or an empty answer", () => {
    expect(verdict(["heißt"], "heisst")).toBe("wrong");
    expect(verdict(["zurückruft"], "zurück ruft")).toBe("wrong");
    expect(verdict(["Ja, ich komme."], "Ja,ich komme")).toBe("near");
    expect(verdict(["sind"], "")).toBe("wrong");
    expect(verdict(["sind"], "?")).toBe("wrong");
    expect(verdict(["…"], "")).toBe("wrong");
  });

  it("takes a typed answer for a say drill", () => {
    const say = drillWith(["Ich bin Ana. Ich bin aus Peru."], "say");
    expect(checkDrill(say, "Ich bin Ana. Ich bin aus Peru", clock).verdict).toBe("correct");
  });
});

describe("checkDrill with a missing comma", () => {
  const check = (answers: string[], answer: string) => checkDrill(drillWith(answers), answer, clock);
  const logged = (answers: string[], answer: string) => {
    const result = check(answers, answer);
    expect(result.verdict).toBe("near");
    return "error" in result;
  };
  const weilAnswer = ["Ich bleibe zu Hause, weil ich krank bin."];

  it("stays near and logs the comma as punctuation only", () => {
    expect(check(weilAnswer, "Ich bleibe zu Hause weil ich krank bin")).toEqual({
      verdict: "near",
      preferred: weilAnswer[0],
      error: {
        at: "2026-01-15T09:00:00.000Z",
        source: "drill",
        sublevelId: "A2.2",
        grammarPointId: "g-subordinate-weil",
        tags: ["punctuation"],
        wrong: "Ich bleibe zu Hause weil ich krank bin",
        right: weilAnswer[0],
      },
    });
  });

  it("logs a comma in the wrong place, but no extra one and no capital", () => {
    expect(logged(weilAnswer, "Ich bleibe zu, Hause weil ich krank bin")).toBe(true);
    expect(logged(weilAnswer, "Ich bleibe, zu Hause, weil ich krank bin")).toBe(false);
    expect(logged(weilAnswer, "ich bleibe zu hause, weil ich krank bin")).toBe(false);
  });

  it("logs nothing when the point is not about punctuation", () => {
    const drill = { ...drillWith(weilAnswer), errorTags: ["word-order" as const] };
    expect(checkDrill(drill, "Ich bleibe zu Hause weil ich krank bin", clock)).not.toHaveProperty("error");
  });

  it("skips complete drills, where a comma may only separate two gaps", () => {
    const drill = drillWith(["ob, Wenn"], "complete");
    expect(checkDrill(drill, "ob Wenn", clock)).toEqual({ verdict: "near", preferred: "ob, Wenn" });
  });

  it("never logs the comma before und or oder, but still the others", () => {
    expect(logged(["Ich koche, und du isst."], "Ich koche und du isst")).toBe(false);
    expect(logged(["Komm, oder bleib."], "Komm oder bleib")).toBe(false);
    expect(logged(["Er sagt, er kocht, und isst."], "Er sagt er kocht und isst")).toBe(true);
    expect(logged(["Ich lache, undankbar ist er."], "Ich lache undankbar ist er")).toBe(true);
  });

  it("logs the comma before und zwar, which is not optional", () => {
    expect(logged(["Die Kosten sind gestiegen, und zwar deutlich."], "Die Kosten sind gestiegen und zwar deutlich")).toBe(true);
    expect(logged(["Ich arbeite bis drei, und am Abend gehe ich einkaufen."], "Ich arbeite bis drei und am Abend gehe ich einkaufen")).toBe(false);
  });

  it("logs the comma before an extended infinitive with zu", () => {
    expect(logged(["Ich habe vor, in Berlin zu studieren."], "Ich habe vor in Berlin zu studieren")).toBe(true);
  });

  it("is content with the commas of any one answer that has these words", () => {
    const either = ["Er hofft heute, bald zu kommen.", "Er hofft, heute bald zu kommen."];
    expect(logged(either, "er hofft, heute bald zu kommen")).toBe(false);
    expect(logged(either, "Er hofft heute, bald zu kommen!")).toBe(false);
    expect(logged(either, "Er hofft heute bald zu kommen")).toBe(true);
  });

  it("compares only with the answers whose words match, and names that one", () => {
    const answers = ["Krank bin ich.", "Ich bleibe, weil ich krank bin."];
    expect(check(answers, "Ich bleibe weil ich krank bin")).toMatchObject({
      preferred: answers[0],
      error: { right: answers[1] },
    });
  });
});

describe("every drill in the curriculum", () => {
  const all = listSublevels().flatMap((s) => s.grammar.flatMap((p) => drillSet(p, [], 0)));

  it("is reached", () => {
    expect(all.length).toBeGreaterThan(1000);
  });

  it("accepts each of its own answers", () => {
    const rejected = all.flatMap((d) =>
      d.answers.filter((a) => checkDrill(d, a, clock).verdict !== "correct").map((a) => `${d.grammarPointId}: ${a}`),
    );
    expect(rejected).toEqual([]);
  });

  it("counts an empty answer and the prompt typed back as wrong", () => {
    const accepted = all.filter((d) => [d.prompt, ""].some((a) => checkDrill(d, a, clock).verdict !== "wrong"));
    expect(accepted).toEqual([]);
  });

  it("logs the commas left out of an answer on punctuation points, outside complete drills", () => {
    const unexpected = all
      .filter((d) => d.errorTags.includes("punctuation"))
      .flatMap((d) =>
        d.answers
          .filter((answer) => {
            const result = checkDrill(d, answer.replaceAll(",", ""), clock);
            if (result.verdict !== "near") return false; // no comma to remove, or the prompt itself
            const owed = d.type !== "complete" && /,(?!\s*(und(?!\s+zwar\s)|oder)\s)/.test(answer);
            return ("error" in result) !== owed;
          })
          .map((answer) => `${d.grammarPointId}: ${answer}`),
      );
    expect(unexpected).toEqual([]);
  });
});

describe("isLoggedToday", () => {
  const clock = createFixedClock();
  const error: ErrorEntry = {
    at: "2026-01-15T09:00:00.000Z",
    source: "drill",
    sublevelId: "A2.2",
    tags: [],
    grammarPointId: "g",
    wrong: "er",
    right: "neuen",
  };

  it("knows the same answer of the same point from today, whatever was typed", () => {
    expect(isLoggedToday(error, [{ ...error, wrong: "es", at: "2026-01-15T07:00:00.000Z" }], clock)).toBe(true);
  });

  it.each([
    ["nothing", []],
    ["another answer", [{ ...error, right: "neue" }]],
    ["another point", [{ ...error, grammarPointId: "h" }]],
    ["a card", [{ ...error, source: "srs" as const }]],
    ["yesterday", [{ ...error, at: "2026-01-14T09:00:00.000Z" }]],
  ])("does not with %s in the log", (_name, log) => {
    expect(isLoggedToday(error, log, clock)).toBe(false);
  });
});

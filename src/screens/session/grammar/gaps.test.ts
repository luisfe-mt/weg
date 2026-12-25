import { describe, expect, it } from "vitest";
import type { PointDrill } from "@/engine/drills";
import { createFakeServices } from "@/test/fakes/services";
import { checkAnswer } from "./gaps";

const clock = createFakeServices().clock;
const drill = (prompt: string, answer: string): PointDrill => ({
  type: "complete",
  prompt,
  answers: [answer],
  grammarPointId: "g-adjective-endings",
  sublevelId: "A2.1",
  errorTags: ["case"],
});
const verdict = (prompt: string, answer: string, typed: string) =>
  checkAnswer(drill(prompt, answer), [typed], clock).verdict;

const NEU = "Ich habe einen neu___ Laptop.";
const NEW = "Das sind neu___ Autos.";
const ADULTS = "Die Erwachsen___ zahlen.";

describe("checkAnswer, a gap glued to a word stem", () => {
  it("marks a doubled stem wrong", () => {
    expect(verdict(NEU, "neuen", "neuneuen")).toBe("wrong");
    expect(verdict(NEU, "neuen", "neuNeuen")).toBe("wrong");
    expect(verdict(NEU, "en", "neuneuen")).toBe("wrong");
    expect(verdict(ADULTS, "Erwachsenen", "ErwachsenErwachsenen")).toBe("wrong");
    expect(verdict(ADULTS, "en", "ErwachsenErwachsenen")).toBe("wrong");
  });

  it("takes the ending or the whole word, whichever is listed", () => {
    for (const listed of ["en", "neuen"])
      for (const typed of ["en", "neuen"]) expect(verdict(NEU, listed, typed)).toBe("correct");
  });

  it("calls the whole word with a wrong capital nearly right, whichever is listed", () => {
    expect(verdict(NEW, "neue", "Neue")).toBe("near");
    expect(verdict(NEW, "e", "Neue")).toBe("near");
    expect(verdict(ADULTS, "en", "erwachsenen")).toBe("near");
    expect(verdict(NEW, "e", "Neuer")).toBe("wrong");
  });
});

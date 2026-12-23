import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getSublevel, listSublevels } from "@/content/curriculum";
import type { Drill, GrammarPoint, L1 } from "@/content/types";
import { drillSet, type PointDrill } from "@/engine/drills";
import { createFakeServices } from "@/test/fakes/services";
import { Session } from "../Session";
import { GrammarBlock } from "./GrammarBlock";
import { checkAnswer, GAP } from "./grammar/gaps";
import type { Lesson, Services } from "./types";

const sublevel = getSublevel("A2.2");
const point = (id: string) => sublevel.grammar.find((g) => g.id === id)!;
const weil = point("g-subordinate-weil");
const dass = point("g-subordinate-dass");

const withDrills = (...drills: Drill[]): GrammarPoint => ({ ...weil, drills });
const transform = (answer: string, prompt = "Schreiben Sie."): Drill => ({
  type: "transform",
  prompt,
  answers: [answer],
});
const complete = (prompt: string, ...answers: string[]): Drill => ({ type: "complete", prompt, answers });
const sentence = "Ich bleibe, weil ich Zeit habe.";

interface Options {
  grammar?: GrammarPoint | null;
  earlier?: GrammarPoint[];
  l1?: L1;
  services?: Services;
}

function show({ grammar = weil, earlier = [], l1 = "en", services = createFakeServices() }: Options = {}) {
  const onDone = vi.fn();
  const view = render(
    <GrammarBlock
      block={{ kind: "grammar", minutes: 12, done: false }}
      plan={{ day: "2026-01-15", sublevelId: "A2.2", lessonIndex: 1, themeId: "theme", blocks: [] }}
      sublevel={sublevel}
      l1={l1}
      services={services}
      paused={false}
      secondsDone={0}
      onDone={onDone}
      grammar={grammar ?? undefined}
      earlierGrammar={earlier}
      seed={7}
    />,
  );
  return { ...view, onDone, services };
}

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const fields = () => screen.getAllByRole<HTMLInputElement>("textbox");
const type = (...values: string[]) =>
  values.forEach((value, i) => fireEvent.change(fields()[i]!, { target: { value } }));
/** What Enter in a field does in a browser: it submits the form. */
const enter = () => fireEvent.submit(fields()[0]!.closest("form")!);
const answer = (...values: string[]) => {
  type(...values);
  enter();
};
const feedback = () => screen.getByRole("status").textContent;
const start = () => click("Start drills");

describe("GrammarBlock, the explanation", () => {
  it.each(["en", "es"] as const)("teaches the point in %s", (l1) => {
    show({ grammar: dass, l1 });
    expect(screen.getByRole("heading", { level: 2 })).toHaveFocus();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(dass.title.de);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(dass.title[l1]);
    expect(screen.getByText(dass.explanation[l1])).toHaveAttribute("lang", l1);
    const examples = within(screen.getByRole("region", { name: "Examples" }));
    for (const example of dass.examples) {
      expect(examples.getByText(example.de)).toHaveClass("text-2xl");
      expect(examples.getByText(example.de)).toHaveAttribute("lang", "de");
      expect(examples.getByText(example[l1])).toBeInTheDocument();
    }
    // Only the mistakes speakers of this language make.
    expect(dass.typicalErrors.some((m) => !m.l1.includes("en"))).toBe(true);
    for (const mistake of dass.typicalErrors) {
      expect(screen.queryByText(mistake.why[l1]) !== null).toBe(mistake.l1.includes(l1));
    }
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("GrammarBlock, the drills", () => {
  it("runs today's drill set, interleaved with earlier ones, typed and checked on Enter", () => {
    const set = drillSet(dass, [weil], 7);
    expect(set.length).toBeGreaterThanOrEqual(8);
    expect(set.length).toBeLessThanOrEqual(12);
    expect(set.some((d) => d.grammarPointId === weil.id)).toBe(true);
    const { onDone } = show({ grammar: dass, earlier: [weil] });
    start();
    for (const [i, drill] of set.entries()) {
      expect(screen.getByText(`Drill ${i + 1} of ${set.length}`)).toBeInTheDocument();
      expect(screen.getByText(drill.instruction!.en)).toBeInTheDocument();
      expect(fields()[0]).toHaveFocus();
      expect(button("Check (Enter)")).toHaveAttribute("type", "submit");
      answer(...fields().map(() => "?"));
      expect(feedback()).toBe(`Not right.Answer: ${drill.answers[0]}`);
      expect(fields()[0]).toHaveAttribute("readonly");
      const on = button(i === set.length - 1 ? "Finish block" : "Next drill");
      expect(on).toHaveFocus();
      expect(onDone).not.toHaveBeenCalled();
      fireEvent.click(on);
    }
    expect(onDone).toHaveBeenCalledExactlyOnceWith(`${set.length} drills, 0 right`);
  });

  it("ends with the number of drills and how many were right", () => {
    const grammar = withDrills(...Array.from({ length: 10 }, (_, i) => transform(`Satz ${i}`)));
    const { onDone } = show({ grammar });
    start();
    for (let i = 0; i < 10; i++) {
      answer(i < 8 ? `Satz ${i}` : "falsch");
      expect(feedback()).toContain(i < 8 ? "Correct." : "Not right.");
      click(i === 9 ? "Finish block" : "Next drill");
    }
    expect(onDone).toHaveBeenCalledExactlyOnceWith("10 drills, 8 right");
  });

  it("shows the preferred answer for a wrong one and logs it", async () => {
    const { services } = show({ grammar: withDrills(transform(sentence), transform("Gut")) });
    start();
    answer("Ich bleibe, weil ich habe Zeit.");
    expect(feedback()).toBe(`Not right.Answer: ${sentence}`);
    expect(await services.errors.list()).toEqual([
      {
        at: "2026-01-15T09:00:00.000Z",
        source: "drill",
        sublevelId: "A2.2",
        grammarPointId: weil.id,
        tags: weil.errorTags,
        wrong: "Ich bleibe, weil ich habe Zeit.",
        right: sentence,
      },
    ]);
    // A second Enter on a checked drill does not check or log it again.
    enter();
    expect(await services.errors.list()).toHaveLength(1);
    click("Next drill");
    expect(feedback()).toBe("");
    answer("Gut");
    expect(await services.errors.list()).toHaveLength(1);
  });

  it("shows and logs a missing comma, and calls it nearly right", async () => {
    const { services, onDone } = show({ grammar: withDrills(transform(sentence)) });
    start();
    answer("Ich bleibe weil ich Zeit habe.");
    expect(feedback()).toBe(`Nearly right: a comma is missing.Answer: ${sentence}`);
    expect(await services.errors.list()).toMatchObject([{ tags: ["punctuation"], right: sentence }]);
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 drill, 0 right");
  });

  it("shows the comma in the listed answer that matches what was typed", () => {
    const other = "Weil ich Zeit habe, bleibe ich.";
    show({ grammar: withDrills({ type: "transform", prompt: "Schreiben Sie.", answers: [sentence, other] }) });
    start();
    answer("Weil ich Zeit habe bleibe ich.");
    expect(feedback()).toBe(`Nearly right: a comma is missing.Answer: ${other}`);
  });

  it("does not log a slip in the capitals", async () => {
    const { services } = show({ grammar: withDrills(transform(sentence)) });
    start();
    answer("ich bleibe, weil ich zeit habe");
    expect(feedback()).toBe(`Nearly right: check the capitals and punctuation.Answer: ${sentence}`);
    expect(await services.errors.list()).toEqual([]);
  });

  it("does not check an empty answer", async () => {
    const { services } = show({ grammar: withDrills(transform(sentence)) });
    start();
    enter();
    answer("   ");
    expect(feedback()).toBe("");
    expect(await services.errors.list()).toEqual([]);
  });

  it("does not let a held Enter key skip the feedback or the explanation", () => {
    show({ grammar: withDrills(transform("Gut"), transform("Gut")) });
    expect(fireEvent.keyDown(button("Start drills"), { key: "Enter", repeat: true })).toBe(false);
    start();
    answer("Gut");
    expect(fireEvent.keyDown(button("Next drill"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button("Next drill"), { key: "Enter" })).toBe(true);
  });
});

describe("GrammarBlock, gaps in the sentence", () => {
  it("has one field per gap inside the sentence and goes to an empty one first", () => {
    show({ grammar: withDrills(complete("___ kommt er? Ich bleibe, ___ er kommt.", "Wann, wenn")) });
    start();
    expect(fields().map((f) => f.getAttribute("aria-label"))).toEqual(["Gap 1 of 2", "Gap 2 of 2"]);
    expect(fields()[0]!.closest("p")).toHaveTextContent("kommt er? Ich bleibe, er kommt.");
    type("Wann");
    enter();
    expect(feedback()).toBe("");
    expect(fields()[1]).toHaveFocus();
    type("Wann ", "wenn");
    enter();
    expect(feedback()).toBe("Correct.");
  });

  it("puts the field after the start of a word when the ending is asked for", () => {
    show({ grammar: withDrills(complete("Die neu___ Kollegin.", "e")) });
    start();
    expect(fields()[0]!.closest("p")).toHaveTextContent("Die neu Kollegin.");
    expect(screen.queryByText("Type the whole word.")).not.toBeInTheDocument();
    answer("e");
    expect(feedback()).toBe("Correct.");
  });

  it("takes the whole word when the content lists whole words", () => {
    show({ grammar: withDrills(complete("Einen neu___ Laptop.", "neuen")) });
    start();
    expect(fields()[0]!.closest("p")).toHaveTextContent("Einen Laptop.");
    expect(fields()[0]).toHaveAttribute("placeholder", "neu…");
    expect(screen.getByText("Type the whole word.")).toBeInTheDocument();
    answer("neuen");
    expect(feedback()).toBe("Correct.");
  });

  // Every listed answer of every `complete` drill, typed gap by gap, is correct.
  it("accepts every listed answer in the curriculum", () => {
    const clock = createFakeServices().clock;
    const failed: string[] = [];
    for (const level of listSublevels()) {
      for (const grammar of level.grammar) {
        for (const drill of drillSet(grammar, [], 1).filter((d): d is PointDrill => d.type === "complete")) {
          const gaps = drill.prompt.split(GAP).length - 1;
          for (const listed of drill.answers) {
            const values = gaps > 1 ? listed.split(/, | … | \/ | /) : [listed];
            if (values.length !== gaps || checkAnswer(drill, values, clock).verdict !== "correct") {
              failed.push(`${grammar.id}: ${drill.prompt} -> ${listed}`);
            }
          }
        }
      }
    }
    expect(failed).toEqual([]);
  });
});

describe("GrammarBlock, typing German letters", () => {
  it("writes the letter where the cursor is, in the field last used, and gives it the focus back", () => {
    show({ grammar: withDrills(complete("___ und ___", "a, b")) });
    start();
    type("x", "Mdchen");
    const second = fields()[1]!;
    second.focus();
    second.setSelectionRange(1, 1);
    button("ä").focus();
    click("ä");
    expect(second).toHaveFocus();
    expect(second.value).toBe("Mädchen");
    expect(second.selectionStart).toBe(2);
    expect(fields()[0]!.value).toBe("x");
  });

  it("writes a capital with Shift, and offers all four letters", () => {
    show({ grammar: withDrills(transform("ÄÖÜßäöü")) });
    start();
    for (const letter of ["ä", "ö", "ü", "ß"]) fireEvent.click(button(letter), { shiftKey: true });
    for (const letter of ["ä", "ö", "ü"]) click(letter);
    enter();
    expect(feedback()).toBe("Correct.");
  });
});

describe("GrammarBlock, when something is missing or fails", () => {
  it("says so when there is no grammar point today", () => {
    const { onDone } = show({ grammar: null });
    expect(screen.getByText("There is no new grammar point today.")).toBeInTheDocument();
    expect(button("Finish block")).toHaveFocus();
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("No new grammar today");
  });

  it("still teaches a point that has no drills, and says there are none", () => {
    const { onDone } = show({ grammar: withDrills() });
    expect(screen.getByText(weil.explanation.en)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("no drills");
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("No drills today");
  });

  it("says that a mistake could not be saved, and goes on", async () => {
    const services = createFakeServices();
    services.errors.add = () => Promise.reject(new Error("database is locked"));
    const { onDone } = show({ grammar: withDrills(transform("Gut")), services });
    start();
    await act(async () => answer("falsch"));
    expect(screen.getByRole("alert")).toHaveTextContent("database is locked");
    expect(feedback()).toContain("Answer: Gut");
    click("Finish block");
    expect(onDone).toHaveBeenCalledWith("1 drill, 0 right");
  });

  it("keeps what was logged when the session is left in the middle", async () => {
    const services = createFakeServices();
    const lesson: Lesson = {
      plan: {
        day: "2026-01-15",
        sublevelId: "A2.2",
        lessonIndex: 1,
        themeId: "theme",
        blocks: [{ kind: "grammar", minutes: 12, done: false }],
      },
      sublevel,
      grammar: weil,
      earlierGrammar: [],
      seed: 7,
      l1: "en",
      shadowLines: [],
    };
    const onExit = vi.fn();
    render(<Session lesson={lesson} services={services} onExit={onExit} />);
    start();
    type("halb getippt");
    fireEvent.keyDown(fields()[0]!, { key: "Escape" });
    click("Resume");
    expect(fields()[0]).toHaveValue("halb getippt");
    expect(fields()[0]).toHaveFocus();
    enter();
    fireEvent.keyDown(button("Next drill"), { key: "Escape" });
    click("Leave session");
    expect(onExit).toHaveBeenCalled();
    expect(await services.errors.list()).toHaveLength(1);
  });
});

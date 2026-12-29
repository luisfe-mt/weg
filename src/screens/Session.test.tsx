import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { getSublevel } from "@/content/curriculum";
import type { BlockKind } from "@/ports/session";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { Gate } from "./Gate";
import { Path } from "./Path";
import { Placement } from "./Placement";
import { Progress } from "./Progress";
import { Session } from "./Session";
import { settled } from "./session/record";
import type { BlockProps, GrammarBlockProps, Lesson, ReadBlockProps, ShadowBlockProps } from "./session/types";
import { Settings } from "./Settings";
import { Talk } from "./Talk";
import { Write } from "./Write";

// Today reads the database, which only exists inside the app window.
vi.mock("./Today", () => ({
  Today: ({ onStart }: { onStart(): void }) => <button onClick={onStart}>Start</button>,
}));

// The real blocks are written by later tickets. These fakes test what the frame promises any block,
// and keep what they were last given in `seen`.
const seen = vi.hoisted(() => ({ props: undefined as unknown }));
const fakeBlock = vi.hoisted(() => (props: BlockProps) => {
  seen.props = props;
  return (
    <button autoFocus onClick={() => props.onDone(`${props.block.kind} finished`)}>
      Finish block
    </button>
  );
});
vi.mock("./session/SrsBlock", () => ({ SrsBlock: fakeBlock }));
vi.mock("./session/GrammarBlock", () => ({ GrammarBlock: fakeBlock }));
vi.mock("./session/WriteBlock", () => ({ WriteBlock: fakeBlock }));
vi.mock("./session/ShadowBlock", () => ({ ShadowBlock: fakeBlock }));
vi.mock("./session/ReadBlock", () => ({
  ReadBlock: (props: ReadBlockProps) => (
    <>
      <button onClick={() => props.onShadowLines(["Ich lerne Deutsch."])}>Hand over lines</button>
      {fakeBlock(props)}
    </>
  ),
}));

const given = <T extends BlockProps = BlockProps>() => seen.props as T;

function fakeLesson(done: BlockKind[] = []): Lesson {
  const sublevel = getSublevel("A2.2");
  const [grammar, earlier] = sublevel.grammar;
  if (!grammar || !earlier) throw new Error("A2.2 needs two grammar points");
  const kinds: BlockKind[] = ["srs", "grammar", "input", "speak", "write"];
  return {
    plan: {
      day: "2026-01-15",
      sublevelId: "A2.2",
      lessonIndex: 1,
      themeId: "theme",
      blocks: kinds.map((kind) => ({ kind, minutes: 10, done: done.includes(kind) })),
    },
    sublevel,
    grammar,
    earlierGrammar: [earlier],
    seed: 7,
    l1: "es",
    shadowLines: [],
  };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
const finishAndContinue = () => {
  click("Finish block");
  click("Continue");
};

beforeEach(() => {
  seen.props = undefined;
});

describe("Session", () => {
  it("shows one block at a time, each with its summary, to the end", () => {
    const onExit = vi.fn();
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={onExit} />);
    const progress = screen.getByRole("progressbar", { name: "Session progress" });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();

    const kinds = ["srs", "grammar", "input", "speak", "write"];
    for (const [i, title] of ["Words", "Grammar", "Reading", "Speaking", "Writing"].entries()) {
      expect(heading()).toBe(title);
      expect(screen.getByText(`Block ${i + 1} of 5, 10 min`)).toBeInTheDocument();
      expect(given().block.kind).toBe(kinds[i]);
      expect(screen.getAllByRole("button", { name: "Finish block" })).toHaveLength(1);
      click("Finish block");
      expect(screen.getByRole("status")).toHaveTextContent(`${kinds[i]} finished`);
      expect(progress.firstElementChild).toHaveStyle({ transform: `translateX(-${80 - 20 * i}%)` });
      click("Continue");
    }

    expect(heading()).toBe("Session done");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    click("Back to Today");
    expect(onExit).toHaveBeenCalled();
  });

  it("gives each block its part of the lesson", () => {
    const lesson = fakeLesson();
    const services = createFakeServices();
    render(<Session lesson={lesson} services={services} onExit={vi.fn()} />);
    expect(given()).toMatchObject({ plan: lesson.plan, sublevel: lesson.sublevel, l1: "es", paused: false });
    expect(given().block).toBe(lesson.plan.blocks[0]);
    expect(given().services).toBe(services);

    finishAndContinue();
    const grammarProps = given<GrammarBlockProps>();
    expect(grammarProps.grammar).toBe(lesson.grammar);
    expect(grammarProps.earlierGrammar).toBe(lesson.earlierGrammar);
    expect(grammarProps.seed).toBe(7);

    finishAndContinue();
    expect(given<ReadBlockProps>().grammar).toBe(lesson.grammar);
  });

  it("passes the lines from the read block to the shadowing block", () => {
    render(<Session lesson={fakeLesson(["srs", "grammar"])} services={createFakeServices()} onExit={vi.fn()} />);
    click("Hand over lines");
    finishAndContinue();
    expect(given<ShadowBlockProps>().lines).toEqual(["Ich lerne Deutsch."]);
    expect(given<ShadowBlockProps>().fromExamples).toBe(false);
  });

  it("starts at the first block the plan has not marked done", () => {
    render(<Session lesson={fakeLesson(["srs", "grammar"])} services={createFakeServices()} onExit={vi.fn()} />);
    expect(heading()).toBe("Reading");
  });

  it("tells a resumed block how long it has already run, and no other block", () => {
    const lesson: Lesson = {
      ...fakeLesson(["srs"]),
      progress: { day: "2026-01-15", sublevelId: "A2.2", blockIndex: 1, secondsDone: 240 },
    };
    render(<Session lesson={lesson} services={createFakeServices()} onExit={vi.fn()} />);
    expect(given().secondsDone).toBe(240);
    finishAndContinue();
    expect(given().secondsDone).toBe(0);
  });

  it("ignores progress saved on another day", () => {
    const lesson: Lesson = { ...fakeLesson(), progress: { day: "2026-01-14", sublevelId: "A2.2", blockIndex: 0, secondsDone: 240 } };
    render(<Session lesson={lesson} services={createFakeServices()} onExit={vi.fn()} />);
    expect(given().secondsDone).toBe(0);
  });

  it("pauses with Esc, resumes, and gives the focus back to the block", () => {
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={vi.fn()} />);
    const finish = screen.getByRole("button", { name: "Finish block" });
    expect(finish).toHaveFocus();

    esc();
    expect(given().paused).toBe(true);
    expect(screen.getByRole("button", { name: "Resume" })).toHaveFocus();
    // Hidden, not removed: the block keeps what the learner typed.
    expect(finish).toBeInTheDocument();
    expect(finish).not.toBeVisible();

    click("Resume");
    expect(given().paused).toBe(false);
    expect(finish).toBeVisible();
    expect(finish).toHaveFocus();

    esc();
    esc();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("gives the focus back to the Pause button after pausing with it", () => {
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={vi.fn()} />);
    const pause = screen.getByRole("button", { name: "Pause (Esc)" });
    // fireEvent.click does not move the focus as a real click or Enter would.
    pause.focus();
    fireEvent.click(pause);
    click("Resume");
    expect(screen.getByRole("button", { name: "Pause (Esc)" })).toHaveFocus();
  });

  it("does not let a held Enter key press the buttons between blocks", () => {
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={() => {}} />);
    click("Finish block");
    const next = screen.getByRole("button", { name: "Continue" });
    // false: the key's default action, which is the click, was cancelled.
    expect(fireEvent.keyDown(next, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(next, { key: "Enter" })).toBe(true);
  });

  it("leaves the focus in the block when Pause is clicked with the mouse", () => {
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={() => {}} />);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Pause (Esc)" }))).toBe(false);
  });

  it("says it is loading until the lesson is built", () => {
    render(<Session services={createFakeServices()} onExit={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading today's session…");
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveFocus();
  });

  it("counts the words learned as known as soon as the cards are finished", async () => {
    const services = createFakeServices();
    render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
    await services.cards.save([
      {
        itemId: "v-zollstock",
        direction: "production",
        lemma: "Zollstock",
        state: "review",
        due: "2026-01-20T09:00:00.000Z",
        stability: 5,
        difficulty: 5,
        scheduledDays: 5,
        learningSteps: 0,
        reps: 2,
        lapses: 0,
        lastReview: "2026-01-15T09:00:00.000Z",
        suspended: false,
      },
    ]);
    click("Finish block");
    await vi.waitFor(async () => expect(await services.known.all()).toContain("Zollstock"));
  });

  it("gives the shadowing block examples of today's point when no text handed any lines", () => {
    const lesson = fakeLesson(["srs", "grammar", "input"]);
    render(<Session lesson={lesson} services={createFakeServices()} onExit={() => {}} />);
    const { lines, fromExamples } = given<ShadowBlockProps>();
    expect(fromExamples).toBe(true);
    expect(lines).toEqual(lesson.grammar!.examples.slice(0, 5).map((e) => e.de));
  });

  it("adds the words reviewed today when the grammar examples are too few", async () => {
    const services = createFakeServices();
    const lesson = fakeLesson(["srs", "grammar", "input"]);
    const word = lesson.sublevel.vocabulary.find((item) => item.example)!;
    await services.cards.save([
      {
        itemId: word.id,
        direction: "recognition",
        lemma: word.lemma,
        state: "learning",
        due: "2026-01-16T09:00:00.000Z",
        stability: 1,
        difficulty: 5,
        scheduledDays: 0,
        learningSteps: 1,
        reps: 1,
        lapses: 0,
        lastReview: "2026-01-15T09:00:00.000Z",
        suspended: false,
      },
    ]);
    const grammar = { ...lesson.grammar!, examples: lesson.grammar!.examples.slice(0, 1) };
    render(<Session lesson={{ ...lesson, grammar, earlierGrammar: [] }} services={services} onExit={() => {}} />);
    await screen.findByRole("button", { name: "Finish block" });
    expect(given<ShadowBlockProps>().lines).toEqual([grammar.examples[0]!.de, word.example!.de]);
  });

  it("saves the lines for shadowing, so that a reopened session still has them", async () => {
    const services = createFakeServices();
    render(<Session lesson={fakeLesson(["srs", "grammar"])} services={services} onExit={() => {}} />);
    click("Hand over lines");
    await vi.waitFor(async () =>
      expect((await services.settings.get("sessionProgress"))?.shadowLines).toEqual(["Ich lerne Deutsch."]),
    );
  });

  it("leaves the time a block holds for a question out of the ledger", async () => {
    const clock = createFixedClock();
    const services = { ...createFakeServices(), clock };
    const view = render(<Session services={services} lesson={fakeLesson()} onExit={vi.fn()} />);
    act(() => given().onHold!(true));
    clock.advance(90_000);
    act(() => given().onHold!(false));
    clock.advance(30_000);
    view.unmount();
    await vi.waitFor(async () => expect((await services.ledger.list()).map((e) => e.seconds)).toEqual([30]));
  });

  it("leaves paused time out of the ledger", async () => {
    const clock = createFixedClock();
    const services = { ...createFakeServices(), clock };
    render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
    clock.advance(60_000);
    click("Pause (Esc)");
    // The window hidden and shown again must not restart the clock of a paused block.
    fireEvent(document, new Event("visibilitychange"));
    clock.advance(120_000);
    click("Resume");
    clock.advance(60_000);
    click("Finish block");
    await vi.waitFor(async () => expect((await services.ledger.list()).map((e) => e.seconds)).toEqual([120]));
  });

  it("saves where the block stands every 30 seconds", async () => {
    vi.useFakeTimers();
    try {
      const clock = createFixedClock();
      const services = { ...createFakeServices(), clock };
      render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
      clock.advance(30_000);
      await vi.advanceTimersByTimeAsync(30_000);
      expect((await services.settings.get("sessionProgress"))?.secondsDone).toBe(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts no time for grammar without a point, or for speaking without a line", async () => {
    const clock = createFixedClock();
    const services = { ...createFakeServices(), clock };
    const lesson = { ...fakeLesson(), grammar: undefined, earlierGrammar: [] };
    render(<Session lesson={lesson} services={services} onExit={() => {}} />);
    clock.advance(30_000);
    click("Finish block");
    click("Continue");
    // Grammar, reading without a text, and speaking.
    for (let block = 0; block < 3; block++) {
      await screen.findByRole("button", { name: "Finish block" });
      clock.advance(60_000);
      click("Finish block");
      click("Continue");
    }
    await settled(services);
    expect((await services.ledger.list()).map((e) => e.seconds)).toEqual([30]);
  });

  it.each([
    [undefined, ["en", "es"]],
    ["es", ["es"]],
  ] as const)("says why there is no lesson in the chosen language, both until then (%s)", async (chosen, shown) => {
    const services = createFakeServices();
    if (chosen) await services.settings.set("explanationLanguage", chosen);
    render(<Session services={services} error="boom" onExit={() => {}} />);
    const said = { en: "Today's session could not be built.", es: "No se ha podido preparar la sesión de hoy." };
    for (const lang of ["en", "es"] as const) {
      await vi.waitFor(() => expect(screen.queryByText(said[lang]) !== null).toBe((shown as readonly string[]).includes(lang)));
    }
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
  });

  it.each([
    ["en", "A reading summary you typed but did not save is lost if you close Weg."],
    ["es", "Si cierras Weg, se pierde el resumen de lectura que hayas escrito y no guardado."],
  ] as const)("says before leaving that the day's work is kept (%s)", (l1, sentence) => {
    render(<Session lesson={{ ...fakeLesson(), l1 }} services={createFakeServices()} onExit={() => {}} />);
    click("Pause (Esc)");
    expect(screen.getByRole("region", { name: "Paused" })).toHaveTextContent(sentence);
  });

  it("lists every block of the day at the end, also those from before a Resume", async () => {
    const services = createFakeServices();
    const first = render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
    finishAndContinue();
    await settled(services);
    first.unmount();
    await settled(services);
    const progress = await services.settings.get("sessionProgress");
    expect(progress?.summaries).toEqual({ "0": "srs finished" });
    // The second block has no stored line, as one finished with an earlier version.
    const lesson = { ...fakeLesson(["srs", "grammar"]), progress };
    render(<Session lesson={lesson} services={services} onExit={() => {}} />);
    click("Hand over lines");
    for (let block = 2; block < 5; block++) finishAndContinue();
    expect(within(screen.getByRole("list")).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Words: srs finished",
      "Grammar: done",
      "Reading: input finished",
      "Speaking: speak finished",
      "Writing: write finished",
    ]);
  });

  it("keeps the open visit while the block runs, and none after it", async () => {
    const clock = createFixedClock();
    const services = { ...createFakeServices(), clock };
    render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
    clock.advance(60_000);
    click("Pause (Esc)");
    await vi.waitFor(async () => expect((await services.settings.get("openVisit"))?.stretches).toHaveLength(1));
    expect(await services.settings.get("openVisit")).toMatchObject({ kind: "srs", plannedMinutes: 10, needsConnection: false });
    click("Resume");
    click("Finish block");
    await settled(services);
    expect(await services.settings.get("openVisit")).toBeNull();
  });

  it("notes on the open visit that a block without a text has done nothing", async () => {
    const services = createFakeServices();
    render(<Session lesson={fakeLesson(["srs", "grammar"])} services={services} onExit={() => {}} />);
    await vi.waitFor(async () =>
      expect(await services.settings.get("openVisit")).toMatchObject({ kind: "input", needsConnection: true }),
    );
  });

  it("has a block's closing line saved as soon as it is finished, before Continue", async () => {
    const services = createFakeServices();
    render(<Session lesson={fakeLesson()} services={services} onExit={() => {}} />);
    click("Finish block");
    await settled(services);
    expect(await services.settings.get("sessionProgress")).toMatchObject({
      blockIndex: 1,
      summaries: { "0": "srs finished" },
    });
  });

  it("can be left from the pause screen", () => {
    const onExit = vi.fn();
    render(<Session lesson={fakeLesson()} services={createFakeServices()} onExit={onExit} />);
    esc();
    click("Leave session");
    expect(onExit).toHaveBeenCalled();
  });

  it("says why when the lesson could not be built", () => {
    render(<Session error="A2.2.json is missing" services={createFakeServices()} onExit={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("A2.2.json is missing");
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveFocus();
  });
});

// Only the title, so the ticket that builds a screen does not have to edit this file.
describe("screens", () => {
  it.each([
    ["Path", Path],
    ["Talk", Talk],
    ["Write", Write],
    ["Progress", Progress],
    ["Settings", Settings],
    ["Gate", Gate],
    ["Placement", Placement],
  ])("%s has its title", (title, Screen) => {
    render(<Screen />);
    expect(heading()).toBe(title);
  });
});

describe("App", () => {
  it("switches screens from the menu, and hides the menu in a session", () => {
    render(<App />);
    // The session is started from Today, not from the menu.
    expect(screen.queryByRole("button", { name: "Session" })).not.toBeInTheDocument();
    for (const name of ["Path", "Talk", "Write", "Progress", "Gate", "Placement", "Settings", "Today"]) {
      click(name);
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    }

    click("Start");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    click("Back to Today");
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
  });
});

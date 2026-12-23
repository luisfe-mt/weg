import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "@/App";
import { getSublevel } from "@/content/curriculum";
import type { BlockKind } from "@/ports/session";
import { createScriptedAiGateway } from "@/test/fakes/ai-gateway";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeGrammarCheck } from "@/test/fakes/grammar-check";
import { createFakeSpeech } from "@/test/fakes/speech";
import * as stores from "@/test/fakes/stores";
import { Gate } from "./Gate";
import { Path } from "./Path";
import { Placement } from "./Placement";
import { Progress } from "./Progress";
import { Session } from "./Session";
import type { Lesson, Services } from "./session/types";
import { Settings } from "./Settings";
import { Talk } from "./Talk";
import { Write } from "./Write";

// Today reads the database, which only exists inside the app window.
vi.mock("@/lib/db", () => ({ getInstalledAt: vi.fn(() => Promise.reject(new Error("no Tauri"))) }));

function fakeServices(): Services {
  const cards = stores.createCardStore();
  return {
    clock: createFixedClock(),
    settings: stores.createSettingsStore(),
    cards,
    reviews: stores.createReviewLog(cards),
    ledger: stores.createLedgerStore(),
    errors: stores.createErrorLog(),
    texts: stores.createTextStore(),
    attempts: stores.createAttemptStore(),
    known: stores.createKnownLemmas(),
    lemmas: stores.createLemmaSource(),
    ai: createScriptedAiGateway(),
    grammarCheck: createFakeGrammarCheck(),
    speech: createFakeSpeech(),
  };
}

function fakeLesson(done: BlockKind[] = []): Lesson {
  const sublevel = getSublevel("A2.2");
  const grammar = sublevel.grammar[0];
  if (!grammar) throw new Error("A2.2 has no grammar");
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
    earlierGrammar: [],
    seed: 1,
    l1: "en",
    shadowLines: [],
  };
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;
const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

describe("Session", () => {
  it("shows one block at a time, each with its summary, to the end", () => {
    const onExit = vi.fn();
    render(<Session lesson={fakeLesson()} services={fakeServices()} onExit={onExit} />);
    const progress = screen.getByRole("progressbar", { name: "Session progress" });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();

    for (const [i, title] of ["Words", "Grammar", "Reading", "Speaking", "Writing"].entries()) {
      expect(heading()).toBe(title);
      expect(screen.getByText(`Block ${i + 1} of 5, 10 min`)).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Finish block" })).toHaveLength(1);
      click("Finish block");
      expect(screen.getByRole("status")).toHaveTextContent("Not built yet");
      expect(progress.firstElementChild).toHaveStyle({ transform: `translateX(-${80 - 20 * i}%)` });
      click("Continue");
    }

    expect(heading()).toBe("Session done");
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    click("Back to Today");
    expect(onExit).toHaveBeenCalled();
  });

  it("starts at the first block the plan has not marked done", () => {
    render(<Session lesson={fakeLesson(["srs", "grammar"])} services={fakeServices()} onExit={vi.fn()} />);
    expect(heading()).toBe("Reading");
  });

  it("pauses with Esc, resumes, and gives the focus back to the block", () => {
    render(<Session lesson={fakeLesson()} services={fakeServices()} onExit={vi.fn()} />);
    const finish = screen.getByRole("button", { name: "Finish block" });
    expect(finish).toHaveFocus();

    esc();
    expect(screen.getByRole("button", { name: "Resume" })).toHaveFocus();
    // Hidden, not removed: the block keeps what the learner typed.
    expect(finish).toBeInTheDocument();
    expect(finish).not.toBeVisible();

    click("Resume");
    expect(finish).toBeVisible();
    expect(finish).toHaveFocus();

    click("Pause (Esc)");
    esc();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
  });

  it("can be left from the pause screen", () => {
    const onExit = vi.fn();
    render(<Session lesson={fakeLesson()} services={fakeServices()} onExit={onExit} />);
    esc();
    click("Leave session");
    expect(onExit).toHaveBeenCalled();
  });

  it("says why when the lesson could not be built", () => {
    render(<Session error="A2.2.json is missing" services={fakeServices()} onExit={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("A2.2.json is missing");
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveFocus();
  });
});

describe("placeholders", () => {
  it.each([
    ["Path", Path],
    ["Talk", Talk],
    ["Write", Write],
    ["Progress", Progress],
    ["Settings", Settings],
    ["Gate", Gate],
    ["Placement", Placement],
  ])("%s has a title and says it is not built", (title, Screen) => {
    render(<Screen />);
    expect(heading()).toBe(title);
    expect(screen.getByText("Not built yet")).toBeInTheDocument();
  });
});

describe("Placement", () => {
  it("saves the picked sublevel, without using up the placement test", async () => {
    const services = fakeServices();
    render(<Placement services={services} />);
    click("A2.2");
    expect(await screen.findByText("Saved. You start at A2.2.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A2.2" })).toHaveAttribute("aria-pressed", "true");
    expect(await services.settings.get("currentSublevelId")).toBe("A2.2");
    expect(await services.settings.get("placement")).toBeUndefined();
  });

  it("reports a failed save", async () => {
    const services = fakeServices();
    services.settings.set = () => Promise.reject(new Error("disk full"));
    render(<Placement services={services} />);
    click("A1.1");
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
  });

  it("does not pretend to save without storage", () => {
    render(<Placement />);
    expect(screen.getByRole("button", { name: "A1.1" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("cannot be saved yet");
  });
});

describe("App", () => {
  it("switches screens from the menu, and hides the menu in a session", async () => {
    render(<App />);
    expect(await screen.findByText(/Local database failed/)).toBeInTheDocument();
    for (const name of ["Path", "Talk", "Write", "Progress", "Gate", "Placement", "Settings"]) {
      click(name);
      expect(heading()).toBe(name);
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    }

    click("Session");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    click("Back to Today");
    expect(heading()).toBe("Weg");
  });
});

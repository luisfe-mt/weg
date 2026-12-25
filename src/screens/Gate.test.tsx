import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getSublevel } from "@/content/curriculum";
import type { FixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { Gate } from "./Gate";

const a22 = getSublevel("A2.2");
const [speaking, writing, listening, reading] = a22.gate.tasks;

/** A learner with `hours` done in A2.2, reading English. */
async function learner(hours = 90) {
  const services = createFakeServices();
  await services.settings.set("explanationLanguage", "en");
  await services.ledger.append({ startedAt: "2026-01-10T08:00:00.000Z", seconds: hours * 3600, sublevelId: "A2.2", skill: "srs" });
  return services;
}

type Learner = Awaited<ReturnType<typeof learner>>;

const handedIn = { startedAt: "2026-01-15T08:00:00.000Z", handedInAt: "2026-01-15T08:01:00.000Z" };

/** The run with the tasks before `taskId` handed in, and `taskId` started `secondsAgo`. */
async function running(services: Learner, taskId: string, secondsAgo = 0) {
  const before = a22.gate.tasks.slice(0, a22.gate.tasks.findIndex((t) => t.id === taskId));
  const startedAt = new Date(services.clock.now().getTime() - secondsAgo * 1000).toISOString();
  await services.settings.set("gateRun", {
    sublevelId: "A2.2",
    gateId: a22.gate.id,
    tasks: Object.fromEntries([...before.map((t) => [t.id, handedIn]), [taskId, { startedAt }]]),
  });
}

async function handIn() {
  fireEvent.click(await screen.findByRole("button", { name: "Hand in" }));
  fireEvent.click(await screen.findByRole("button", { name: "Yes, hand in" }));
}

const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }, { timeout: 3000 }));
const run = async (services: Learner) => (await services.settings.get("gateRun"))!;

/** A microphone whose recording the test drives: what `stop` does, and when the permission comes. */
function microphone(services: Learner, stop: () => Promise<{ path: string }> = async () => ({ path: "take.webm" })) {
  const cancel = vi.fn();
  const stopped = vi.fn(stop);
  const record = vi.fn(async () => ({ stop: stopped, cancel, ended: new Promise<void>(() => {}) }));
  services.speech.record = record;
  return { record, cancel, stop: stopped };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const advance = (services: Learner, ms: number) => (services.clock as FixedClock).advance(ms);
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

describe("Gate", () => {
  it("is locked below 90% of the hours, with no way in", async () => {
    render(<Gate services={await learner(89)} />);

    expect(await screen.findByText("A2.2: 89 of 90 hours")).toBeInTheDocument();
    expect(screen.getByText(/The gate test is locked/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("starts with the first task of the spec and offers no skip", async () => {
    const services = await learner();
    render(<Gate services={services} />);

    expect(await screen.findByText(/Task 1 of 4/)).toHaveTextContent(speaking!.format);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Start task"]);
    fireEvent.click(screen.getByRole("button", { name: "Start task" }));
    expect(await screen.findByRole("timer")).toHaveTextContent("5:00 left");
    expect(screen.getByText(speaking!.instructions, { normalizer: (s) => s })).toBeInTheDocument();
  });

  it("records a take, shows what was heard, and keeps the yes and the confidence apart", async () => {
    const services = await learner();
    vi.spyOn(services.ai, "transcribe").mockResolvedValue({ text: "Ich brauche ein Dokument.", confidence: "unsure" });
    render(<Gate services={services} />);

    fireEvent.click(await screen.findByRole("button", { name: "Start task" }));
    fireEvent.click(await screen.findByRole("button", { name: "Record" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop recording" }));
    expect(await screen.findByText("Ich brauche ein Dokument.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, that is what I said" }));
    await handIn();

    expect(await screen.findByText(/Task 2 of 4/)).toBeInTheDocument();
    const stored = (await services.settings.get("gateRun"))!.tasks[speaking!.id]!;
    expect(stored.recordings).toEqual([
      { path: "recordings/gate-1.webm", text: "Ich brauche ein Dokument.", confidence: "unsure", confirmed: true },
    ]);
    expect(await services.attempts.list()).toMatchObject([
      { kind: "speaking", taskId: speaking!.id, audioPath: "recordings/gate-1.webm" },
    ]);
  });

  it("never takes a transcript without a confidence for a sure one", async () => {
    const services = await learner();
    vi.spyOn(services.ai, "transcribe").mockResolvedValue({ text: "Hallo." });
    render(<Gate services={services} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start task" }));
    fireEvent.click(await screen.findByRole("button", { name: "Record" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop recording" }));

    await screen.findByText("Hallo.");
    expect((await services.settings.get("gateRun"))!.tasks[speaking!.id]!.recordings![0]!.confidence).toBe("unknown");
  });

  it("keeps the text over closing the app, and the clock has run on", async () => {
    const services = await learner();
    await running(services, writing!.id);
    const first = render(<Gate services={services} />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Your answer" }), { target: { value: "Liebe Frau Weber" } });
    first.unmount();
    (services.clock as FixedClock).advance(5 * 60_000);
    render(<Gate services={services} />);

    expect(await screen.findByRole("textbox", { name: "Your answer" })).toHaveValue("Liebe Frau Weber");
    expect(screen.getByRole("timer")).toHaveTextContent("15:00 left");
  });

  it("hands in what is there when the time has run out", async () => {
    const services = await learner();
    await running(services, writing!.id);
    const stored = (await services.settings.get("gateRun"))!;
    stored.tasks[writing!.id]!.text = "Zu spät";
    await services.settings.set("gateRun", stored);
    (services.clock as FixedClock).advance(21 * 60_000);
    render(<Gate services={services} />);

    expect(await screen.findByText(/Task 3 of 4/)).toBeInTheDocument();
    expect(await services.attempts.list()).toMatchObject([{ response: "Zu spät", taskId: writing!.id }]);
  });

  it("plays the listening text no more often than allowed, never showing it", async () => {
    const services = await learner();
    await running(services, listening!.id);
    const first = render(<Gate services={services} />);
    fireEvent.click(await screen.findByRole("button", { name: "Play (2 left)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Play (1 left)" }));
    first.unmount();
    render(<Gate services={services} />);

    expect(await screen.findByRole("button", { name: "Play (0 left)" })).toBeDisabled();
    const script = (listening as { material: { text: string } }).material.text;
    expect(document.body).not.toHaveTextContent(script.slice(0, 40));
  });

  it("takes reading answers and ends without claiming a result", async () => {
    const services = await learner();
    await running(services, reading!.id);
    render(<Gate services={services} />);
    fireEvent.click((await screen.findAllByRole("radio", { name: "richtig" }))[0]!);
    await handIn();

    expect(await screen.findByText(/there is no result: nothing is passed or failed/)).toBeInTheDocument();
    expect((await services.settings.get("gateRun"))!.tasks[reading!.id]!.keyed).toEqual({ grund: "richtig" });
    expect(await services.gates.list()).toEqual([]);
  });

  it("says so when storage cannot be read", async () => {
    const services = await learner();
    vi.spyOn(services.ledger, "list").mockRejectedValue(new Error("broken"));
    render(<Gate services={services} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("could not be read");
  });

  it("keeps what was written since when a transcript arrives after its screen was left", async () => {
    const services = await learner();
    const heard = deferred<{ text: string; confidence: "sure" }>();
    services.ai.transcribe = () => heard.promise;
    const first = render(<Gate services={services} />);
    await click("Start task");
    await click("Record");
    await click("Stop recording");
    await settle();
    await handIn();
    await screen.findByText(/Task 2 of 4/);
    first.unmount();
    render(<Gate services={services} />);
    await click("Start task");
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Liebe Frau Weber" } });
    await act(async () => heard.resolve({ text: "Hallo.", confidence: "sure" }));
    await settle();

    const stored = await run(services);
    expect(stored.tasks[writing!.id]!.text).toBe("Liebe Frau Weber");
    expect(stored.tasks[speaking!.id]!.recordings![0]!.text).toBe("Hallo.");
    expect(screen.getByRole("textbox")).toHaveValue("Liebe Frau Weber");
  });

  it("switches a microphone off that is granted after the screen was left, and records once", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    const granted = deferred<void>();
    const mic = microphone(services);
    const give = mic.record.getMockImplementation()!;
    mic.record.mockImplementation(async () => (await granted.promise, give()));
    const view = render(<Gate services={services} />);
    await click("Record");
    fireEvent.click(screen.getByRole("button", { name: /Record|Starting/ }));
    view.unmount();
    await act(async () => granted.resolve());
    await settle();

    expect(mic.record).toHaveBeenCalledTimes(1);
    expect(mic.cancel).toHaveBeenCalled();
  });

  it("keeps the take when the screen is left while recording", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    const mic = microphone(services);
    const view = render(<Gate services={services} />);
    await click("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    view.unmount();
    await settle();

    expect(mic.stop).toHaveBeenCalled();
    expect((await run(services)).tasks[speaking!.id]!.recordings).toMatchObject([{ path: "take.webm" }]);
  });

  it("waits for a take that is still being saved before it hands in", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    const saved = deferred<{ path: string }>();
    microphone(services, () => saved.promise);
    render(<Gate services={services} />);
    await click("Record");
    await click("Stop recording");
    await handIn();
    await settle();
    expect((await run(services)).tasks[speaking!.id]!.handedInAt).toBeUndefined();
    await act(async () => saved.resolve({ path: "slow.webm" }));
    await screen.findByText(/Task 2 of 4/);

    expect(await services.attempts.list()).toMatchObject([{ audioPath: "slow.webm" }]);
  });

  it("keeps a recording that could not be saved and offers to save it again", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    let fail = true;
    microphone(services, async () => {
      if (fail) throw new Error("disk full");
      return { path: "again.webm" };
    });
    render(<Gate services={services} />);
    await click("Record");
    await click("Stop recording");
    await screen.findByRole("button", { name: "Save recording again" });
    await handIn();
    await settle();
    expect((await run(services)).tasks[speaking!.id]!.handedInAt).toBeUndefined();
    fail = false;
    await click("Save recording again");
    await settle();

    expect((await run(services)).tasks[speaking!.id]!.recordings).toMatchObject([{ path: "again.webm" }]);
  });

  it("saves the take and hands in when the time runs out while recording", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    microphone(services);
    render(<Gate services={services} />);
    await click("Record");
    await screen.findByRole("button", { name: "Stop recording" });
    advance(services, 6 * 60_000);

    expect(await screen.findByText(/Task 2 of 4/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(await services.attempts.list()).toMatchObject([{ audioPath: "take.webm" }]);
  });

  it("gets a transcript later after it failed", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    const transcribe = vi.spyOn(services.ai, "transcribe").mockRejectedValueOnce(new Error("offline"));
    transcribe.mockResolvedValue({ text: "Guten Tag.", confidence: "sure" });
    render(<Gate services={services} />);
    await click("Record");
    await click("Stop recording");
    await click("Get transcript 1");

    expect(await screen.findByText("Guten Tag.")).toBeInTheDocument();
  });

  it("says when a hand-in could not be saved, and saves it on the next try", async () => {
    const services = await learner();
    await running(services, writing!.id);
    const save = vi.spyOn(services.attempts, "save").mockRejectedValueOnce(new Error("locked"));
    render(<Gate services={services} />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Hallo" } });
    await handIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be saved");
    await handIn();

    expect(await screen.findByText(/Task 3 of 4/)).toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("asks before handing in, and warns when there is nothing to hand in", async () => {
    const services = await learner();
    await running(services, writing!.id);
    render(<Gate services={services} />);
    await click("Hand in");
    expect(screen.getByText(/There is nothing to hand in yet/)).toBeInTheDocument();
    await click("Go on working");

    expect((await run(services)).tasks[writing!.id]!.handedInAt).toBeUndefined();
  });

  it("does not start a speaking clock while the microphone does not work", async () => {
    const services = await learner();
    services.speech.record = async () => Promise.reject(new Error("no microphone"));
    render(<Gate services={services} />);
    await click("Start task");

    expect(await screen.findByRole("alert")).toHaveTextContent("Recording did not work");
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
  });

  it("allows a new sitting after a technical failure, and not after an empty hand-in", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    services.speech.record = async () => Promise.reject(new Error("unplugged"));
    render(<Gate services={services} />);
    await click("Record");
    await screen.findByRole("alert");
    await handIn();
    await click("Start a new sitting");

    expect(await screen.findByText(/Task 1 of 4/)).toBeInTheDocument();
    expect((await run(services)).tasks).toEqual({});
  });

  it("offers no new sitting after an ordinary empty hand-in", async () => {
    const services = await learner();
    await running(services, speaking!.id);
    render(<Gate services={services} />);
    await handIn();
    await screen.findByText(/Task 2 of 4/);

    expect(screen.queryByRole("button", { name: "Start a new sitting" })).not.toBeInTheDocument();
  });

  it("ends the task when the clock was set back", async () => {
    const services = await learner();
    await running(services, writing!.id);
    const view = render(<Gate services={services} />);
    await screen.findByRole("textbox");
    view.unmount();
    advance(services, -10 * 60_000);
    render(<Gate services={services} />);

    expect(await screen.findByText(/Task 3 of 4/)).toBeInTheDocument();
  });

  it("announces five minutes and one minute", async () => {
    const services = await learner();
    await running(services, writing!.id, 15 * 60 + 1);
    render(<Gate services={services} />);
    expect(await screen.findByText("5 minutes left")).toHaveAttribute("role", "status");
    advance(services, 4 * 60_000);

    await screen.findByText("1 minute left", undefined, { timeout: 3000 });
  });

  it("keeps a listening task closed while no voice is ready", async () => {
    const services = await learner();
    await services.settings.set("gateRun", {
      sublevelId: "A2.2",
      gateId: a22.gate.id,
      tasks: { [speaking!.id]: handedIn, [writing!.id]: handedIn },
    });
    services.speech.status = async () => ({ state: "unavailable" });
    render(<Gate services={services} />);

    expect(await screen.findByRole("button", { name: "Start task" })).toBeDisabled();
  });

  it("does not carry over the run of another gate", async () => {
    const services = await learner();
    await services.settings.set("gateRun", { sublevelId: "A2.1", gateId: "gate-a2-1", tasks: { [speaking!.id]: handedIn } });
    render(<Gate services={services} />);

    expect(await screen.findByText(/Task 1 of 4/)).toBeInTheDocument();
  });
});


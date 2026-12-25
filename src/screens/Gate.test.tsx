import { fireEvent, render, screen } from "@testing-library/react";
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
    expect(screen.getByRole("timer")).toHaveTextContent("5:00 left");
    expect(screen.getByText(speaking!.instructions, { normalizer: (s) => s })).toBeInTheDocument();
  });

  it("records a take, shows what was heard, and keeps the yes and the confidence apart", async () => {
    const services = await learner();
    vi.spyOn(services.ai, "transcribe").mockResolvedValue({ text: "Ich brauche ein Dokument.", confidence: "unsure" });
    render(<Gate services={services} />);

    fireEvent.click(await screen.findByRole("button", { name: "Start task" }));
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop recording" }));
    expect(await screen.findByText("Ich brauche ein Dokument.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Yes, that is what I said" }));
    fireEvent.click(screen.getByRole("button", { name: "Hand in" }));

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
    fireEvent.click(screen.getByRole("button", { name: "Record" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Hand in" }));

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
});

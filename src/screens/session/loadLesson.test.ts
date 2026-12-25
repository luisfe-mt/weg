import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeServices } from "@/test/fakes/services";
import { loadLesson } from "./loadLesson";
import { record, SAVE_LIMIT_MS, SaveLost } from "./record";

afterEach(() => vi.useRealTimers());

// The fake clock stands at 15 Jan 2026.
const PROGRESS = { day: "2026-01-15", sublevelId: "A2.2", blockIndex: 2, secondsDone: 40 };

describe("loadLesson", () => {
  it("reads only after what was handed to be written is in", async () => {
    const services = createFakeServices();
    void record(services, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await services.settings.set("sessionProgress", PROGRESS);
    });
    expect((await loadLesson(services)).progress).toEqual(PROGRESS);
  });

  it("seeds the drills with the number of the lesson", async () => {
    const services = createFakeServices();
    expect((await loadLesson(services)).seed).toBe(1);
    await services.ledger.append({ startedAt: "2026-01-14T09:00:00.000Z", seconds: 600, sublevelId: "A2.2", skill: "grammar" });
    expect((await loadLesson(services)).seed).toBe(2);
  });

  it("says once that a save was given up on, and loads on the next try", async () => {
    vi.useFakeTimers();
    const services = createFakeServices();
    record(services, () => new Promise(() => {})).catch(() => {});
    const first = expect(loadLesson(services)).rejects.toBeInstanceOf(SaveLost);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    await first;
    await expect(loadLesson(services)).resolves.toHaveProperty("plan");
  });

  it("does not stay on a save of its own that hangs", async () => {
    vi.useFakeTimers();
    const services = createFakeServices();
    const add = services.known.add;
    services.known.add = () => new Promise(() => {});
    const first = expect(loadLesson(services)).rejects.toBeInstanceOf(SaveLost);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    await first;
    services.known.add = add;
    await expect(loadLesson(services)).resolves.toHaveProperty("plan");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeServices } from "@/test/fakes/services";
import { record, SAVE_LIMIT_MS, SaveLost, settled, takeLost } from "./record";

afterEach(() => vi.useRealTimers());

describe("record", () => {
  it("writes one after the other, also after a write that failed", async () => {
    const services = createFakeServices();
    const done: string[] = [];
    let release = () => {};
    const first = record(services, async () => {
      await new Promise<void>((resolve) => (release = resolve));
      done.push("first");
      throw new Error("disk full");
    });
    const second = record(services, async () => void done.push("second"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(done).toEqual([]);
    release();
    await expect(first).rejects.toThrow("disk full");
    await second;
    await settled(services);
    expect(done).toEqual(["first", "second"]);
    expect(takeLost(services)).toBe(false);
  });

  /** A write that is given up on and arrives only when `arrive` is called. */
  async function late(replaces: string | undefined) {
    vi.useFakeTimers();
    const services = createFakeServices();
    let stored = "";
    let arrive = () => {};
    const old = () => new Promise<void>((resolve) => (arrive = () => ((stored = "old"), resolve())));
    record(services, old, replaces).catch(() => {});
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    return {
      services,
      stored: () => stored,
      write: (value: string) => record(services, async () => void (stored = value), replaces),
      arrive: async () => {
        arrive();
        await vi.advanceTimersByTimeAsync(0);
        await settled(services);
      },
    };
  }

  it("puts the newest value back when a given-up write arrives over it", async () => {
    const world = await late("progress");
    await world.write("newer");
    await world.write("newest");
    await world.arrive();
    expect(world.stored()).toBe("newest");
  });

  it("leaves a given-up write alone when nothing newer was written, or it replaces nothing", async () => {
    const alone = await late("progress");
    await alone.arrive();
    expect(alone.stored()).toBe("old");
    const append = await late(undefined);
    await append.write("newer");
    await append.arrive();
    expect(append.stored()).toBe("old");
  });

  it("gives up on a write that hangs, goes on, and says so once", async () => {
    vi.useFakeTimers();
    const services = createFakeServices();
    const hung = record(services, () => new Promise(() => {}));
    const failed = expect(hung).rejects.toBeInstanceOf(SaveLost);
    let next = false;
    void record(services, async () => void (next = true));
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS - 1);
    expect(next).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    expect(next).toBe(true);
    expect(takeLost(services)).toBe(true);
    expect(takeLost(services)).toBe(false);
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/adapters/sqlite/test-db";
import { getSublevel, listSublevels } from "@/content/curriculum";
import { cardsFor } from "@/engine/scheduler";
import { createFixedClock } from "@/test/fakes/clock";
import { createFakeServices } from "@/test/fakes/services";
import { createServices } from "./services";
import { startup } from "./startup";

const clock = createFixedClock();
const kept = cardsFor(getSublevel("A2.2").vocabulary[0]!, clock);
const gone = kept.map((c) => ({ ...c, itemId: "v-not-in-the-content" }));
const versions = Object.fromEntries(listSublevels().map((s) => [s.id, s.specVersion]));

const suspended = async (services: ReturnType<typeof createFakeServices>) =>
  (await services.cards.all()).filter((c) => c.suspended).map((c) => `${c.itemId} ${c.direction}`);

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

async function world() {
  const services = createFakeServices();
  await services.cards.save([...kept, ...gone]);
  return services;
}

describe("startup", () => {
  it("suspends the cards of removed words on the real stores, and deletes none", async () => {
    const t = createTestDb();
    const services = createServices({ db: t.db, clock });
    await services.cards.save([...kept, ...gone]);
    await startup(services);
    const all = await services.cards.all();
    expect(all).toHaveLength(4);
    expect(all.filter((c) => c.suspended).map((c) => c.itemId)).toEqual(gone.map((c) => c.itemId));
    expect(await services.settings.get("specVersionsSeen")).toEqual(versions);
  });

  it("writes nothing while the versions are unchanged", async () => {
    const services = await world();
    await services.settings.set("specVersionsSeen", versions);
    const writes = [vi.spyOn(services.cards, "save"), vi.spyOn(services.settings, "set")];
    expect(await startup(services)).toBeUndefined();
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it("does it at the next start when saving the cards failed", async () => {
    const services = await world();
    vi.spyOn(services.cards, "save").mockRejectedValueOnce(new Error("disk full"));
    await expect(startup(services)).resolves.toBeUndefined();
    expect(await services.settings.get("specVersionsSeen")).toBeUndefined();
    await startup(services);
    expect(await suspended(services)).toHaveLength(2);
    expect(await services.settings.get("specVersionsSeen")).toEqual(versions);
  });

  it("repeats safely when the versions could not be stored", async () => {
    const services = await world();
    vi.spyOn(services.settings, "set").mockRejectedValueOnce(new Error("closed"));
    await startup(services);
    const again = await startup(services);
    expect(again?.suspend).toEqual([]);
    expect(await suspended(services)).toHaveLength(2);
    expect(await services.settings.get("specVersionsSeen")).toEqual(versions);
  });

  it("does not fail when the content cannot be loaded", async () => {
    const services = await world();
    const broken = () => {
      throw new Error("bad content");
    };
    await expect(startup(services, broken)).resolves.toBeUndefined();
    expect(await suspended(services)).toEqual([]);
  });

  it("reports removed grammar points", async () => {
    const services = await world();
    await services.errors.add([
      { at: clock.now().toISOString(), source: "drill", sublevelId: "A2.2", tags: [], grammarPointId: "g-gone", wrong: "x", right: "y" },
    ]);
    expect((await startup(services))?.removedGrammarIds).toEqual(["g-gone"]);
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), "g-gone");
  });
});

import { describe, expect, it } from "vitest";
import { createRandom } from "./random";

const take = (seed: number) => {
  const next = createRandom(seed);
  return Array.from({ length: 100 }, next);
};

describe("createRandom", () => {
  it("gives one sequence for one seed", () => {
    expect(take(42)).toEqual(take(42));
  });

  it("gives another sequence for another seed", () => {
    expect(take(42)).not.toEqual(take(43));
  });

  it("stays from 0 up to 1", () => {
    for (const n of take(7)) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });
});

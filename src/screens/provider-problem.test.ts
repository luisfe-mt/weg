import { describe, expect, it } from "vitest";
import { failureOf } from "./provider-problem";

describe("failureOf", () => {
  it.each([
    [499, "request-refused"],
    [500, "provider-fault"],
  ])("reads status %s as %s", (status, failure) => {
    expect(failureOf({ kind: "http", status })).toBe(failure);
  });
});

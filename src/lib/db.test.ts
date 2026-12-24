import { describe, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-sql", () => ({ default: { load } }));

describe("getDb", () => {
  it("tries again after a failed load and keeps the connection that works", async () => {
    const { getDb } = await import("./db");
    const connection = {};
    load.mockRejectedValueOnce(new Error("locked")).mockResolvedValue(connection);
    await expect(getDb()).rejects.toThrow("locked");
    expect(await getDb()).toBe(connection);
    expect(await getDb()).toBe(connection);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

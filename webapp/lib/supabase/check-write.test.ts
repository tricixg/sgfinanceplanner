import { afterEach, describe, expect, it, vi } from "vitest";
import { mustWrite, undoWrite } from "@/lib/supabase/check-write";

afterEach(() => vi.restoreAllMocks());

describe("mustWrite", () => {
  it("resolves when the write succeeded", async () => {
    await expect(mustWrite(Promise.resolve({ error: null }))).resolves.toBeUndefined();
  });

  it("throws when the database refused the write", async () => {
    await expect(
      mustWrite(Promise.resolve({ error: { message: "new row violates row-level security policy" } }))
    ).rejects.toThrow("new row violates row-level security policy");
  });
});

describe("undoWrite", () => {
  it("returns true when the undo succeeded", async () => {
    expect(await undoWrite("test", Promise.resolve({ error: null }))).toBe(true);
  });

  it("logs a refused undo and returns false instead of throwing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await undoWrite("test", Promise.resolve({ error: { message: "refused" } }), { id: "x" })).toBe(false);
    expect(log).toHaveBeenCalledWith("[test] undo step failed", { id: "x", error: "refused" });
  });

  it("logs a thrown undo and returns false", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await undoWrite("test", Promise.reject(new Error("offline")))).toBe(false);
    expect(log).toHaveBeenCalled();
  });
});

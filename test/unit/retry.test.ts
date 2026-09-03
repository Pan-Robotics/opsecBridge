import { describe, it, expect } from "vitest";
import { withRetry } from "../../src/lib/retry.js";

describe("withRetry", () => {
  it("returns on first success without sleeping", async () => {
    const slept: number[] = [];
    const v = await withRetry(async () => 42, { sleep: async (ms) => { slept.push(ms); } });
    expect(v).toBe(42);
    expect(slept).toEqual([]);
  });
  it("backs off exponentially, capped, then succeeds", async () => {
    const slept: number[] = [];
    let n = 0;
    const v = await withRetry(
      async () => { if (++n < 4) throw new Error("flake"); return "ok"; },
      { retries: 5, baseMs: 100, maxMs: 300, sleep: async (ms) => { slept.push(ms); } },
    );
    expect(v).toBe("ok");
    expect(slept).toEqual([100, 200, 300]);
  });
  it("gives up after retries and rethrows the last error", async () => {
    let n = 0;
    await expect(withRetry(async () => { n++; throw new Error("nope"); }, { retries: 2, sleep: async () => {} })).rejects.toThrow("nope");
    expect(n).toBe(3);
  });
  it("stops early when shouldRetry says no", async () => {
    let n = 0;
    await expect(
      withRetry(async () => { n++; throw new Error("fatal"); }, { retries: 5, sleep: async () => {}, shouldRetry: () => false }),
    ).rejects.toThrow("fatal");
    expect(n).toBe(1);
  });
});

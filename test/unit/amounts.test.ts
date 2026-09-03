import { describe, it, expect } from "vitest";
import { toBaseUnits, fromBaseUnits, validateAmount } from "../../src/lib/amounts.js";

describe("toBaseUnits", () => {
  it("converts 10000 ARROW at 18 decimals", () => {
    expect(toBaseUnits("10000", 18)).toBe(10000000000000000000000n);
  });
  it("handles decimals in input", () => {
    expect(toBaseUnits("1.5", 6)).toBe(1500000n);
  });
  it("rejects excess precision", () => {
    expect(() => toBaseUnits("1.1234567", 6)).toThrow(/precision/i);
  });
  it("rejects negatives and garbage", () => {
    expect(() => toBaseUnits("-1", 18)).toThrow();
    expect(() => toBaseUnits("abc", 18)).toThrow();
  });
});

describe("fromBaseUnits", () => {
  it("round-trips", () => {
    expect(fromBaseUnits(10000000000000000000000n, 18)).toBe("10000");
  });
});

describe("validateAmount", () => {
  it("flags amount over wallet balance", () => {
    const r = validateAmount(100n, 50n, 1000n);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/balance/i);
  });
  it("flags amount over L1 escrow", () => {
    const r = validateAmount(100n, 1000n, 50n);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/escrow/i);
  });
  it("passes when covered by both", () => {
    expect(validateAmount(100n, 1000n, 1000n).ok).toBe(true);
  });
  it("rejects zero", () => {
    expect(validateAmount(0n, 1000n, 1000n).ok).toBe(false);
  });
});

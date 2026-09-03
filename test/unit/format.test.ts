import { describe, it, expect } from "vitest";
import { shortAddress, formatDuration, explorerTx, explorerAddress, groupThousands } from "../../src/lib/format.js";

describe("shortAddress", () => {
  it("elides the middle", () => {
    expect(shortAddress("0x78b3C724A2F663D11373C4a1978689271895256f")).toBe("0x78b3...256f");
  });
  it("leaves short strings alone", () => {
    expect(shortAddress("0x1234")).toBe("0x1234");
  });
});

describe("formatDuration", () => {
  it("picks the two most significant units", () => {
    expect(formatDuration(7 * 86400 - 1)).toBe("6d 23h");
    expect(formatDuration(3 * 3600 + 5 * 60)).toBe("3h 05m");
    expect(formatDuration(12 * 60 + 30)).toBe("12m");
    expect(formatDuration(45)).toBe("45s");
  });
  it("never goes negative", () => {
    expect(formatDuration(-10)).toBe("0s");
  });
});

describe("explorer links", () => {
  it("routes L2 txs to optimistic.etherscan and L1 to etherscan", () => {
    expect(explorerTx("l2", "0xabc")).toBe("https://optimistic.etherscan.io/tx/0xabc");
    expect(explorerTx("l1", "0xabc")).toBe("https://etherscan.io/tx/0xabc");
    expect(explorerAddress("l1", "0xdef")).toBe("https://etherscan.io/address/0xdef");
  });
});

describe("groupThousands", () => {
  it("groups the integer part only", () => {
    expect(groupThousands("10000")).toBe("10,000");
    expect(groupThousands("1234567.000123")).toBe("1,234,567.000123");
    expect(groupThousands("12")).toBe("12");
    expect(groupThousands("0.5")).toBe("0.5");
  });
});

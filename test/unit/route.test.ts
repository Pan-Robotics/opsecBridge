import { describe, it, expect } from "vitest";
import { parseHash, buildHash } from "../../src/lib/route.js";
import { formatAmount } from "../../src/lib/format.js";

describe("parseHash", () => {
  it("defaults to resolve", () => {
    expect(parseHash("")).toEqual({ route: "resolve", params: {} });
    expect(parseHash("#/")).toEqual({ route: "resolve", params: {} });
    expect(parseHash("#/nope")).toEqual({ route: "resolve", params: {} });
  });
  it("parses route and params", () => {
    expect(parseHash("#/withdraw?token=0xabc")).toEqual({ route: "withdraw", params: { token: "0xabc" } });
    expect(parseHash("#/track/?tx=0x1&empty=")).toEqual({ route: "track", params: { tx: "0x1" } });
  });
  it("round-trips through buildHash", () => {
    const h = buildHash("track", { tx: "0x1", skip: undefined });
    expect(h).toBe("#/track?tx=0x1");
    expect(parseHash(h)).toEqual({ route: "track", params: { tx: "0x1" } });
    expect(buildHash("resolve")).toBe("#/resolve");
  });
});

describe("formatAmount", () => {
  it("trims and groups", () => {
    expect(formatAmount(10000n * 10n ** 18n, 18)).toBe("10,000");
    expect(formatAmount(1500000n, 6)).toBe("1.5");
    expect(formatAmount(123456789n, 6)).toBe("123.4567");
    expect(formatAmount(1n, 18)).toBe("0");
    expect(formatAmount(0n, 18)).toBe("0");
    expect(formatAmount(5n, 0)).toBe("5");
  });
});

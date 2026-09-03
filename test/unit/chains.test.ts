import { describe, it, expect } from "vitest";
import { checkChain, requiredChainId, L1_CHAIN_ID, L2_CHAIN_ID } from "../../src/lib/chains.js";
import { rpcUrls, PUBLIC_L1_RPCS, PUBLIC_L2_RPCS } from "../../src/lib/rpc.js";

describe("requiredChainId", () => {
  it("withdraw needs OP Mainnet; prove and finalize need Ethereum", () => {
    expect(requiredChainId("withdraw")).toBe(L2_CHAIN_ID);
    expect(requiredChainId("prove")).toBe(L1_CHAIN_ID);
    expect(requiredChainId("finalize")).toBe(L1_CHAIN_ID);
    expect(L2_CHAIN_ID).toBe(10);
    expect(L1_CHAIN_ID).toBe(1);
  });
  it("reads have no chain requirement", () => {
    expect(requiredChainId("resolve")).toBeNull();
    expect(requiredChainId("track")).toBeNull();
  });
});

describe("checkChain", () => {
  it("flags a switch when the wallet is on the wrong chain", () => {
    expect(checkChain("withdraw", 1)).toEqual({ required: 10, needsSwitch: true, label: "OP Mainnet" });
    expect(checkChain("prove", 10)).toEqual({ required: 1, needsSwitch: true, label: "Ethereum" });
    expect(checkChain("finalize", undefined)).toMatchObject({ required: 1, needsSwitch: true });
  });
  it("is satisfied on the right chain", () => {
    expect(checkChain("withdraw", 10).needsSwitch).toBe(false);
    expect(checkChain("finalize", 1).needsSwitch).toBe(false);
  });
  it("never asks to switch for read-only actions", () => {
    expect(checkChain("resolve", 8453)).toEqual({ required: null, needsSwitch: false });
    expect(checkChain("track", undefined)).toEqual({ required: null, needsSwitch: false });
  });
});

describe("rpcUrls", () => {
  it("uses public defaults when no env is set", () => {
    expect(rpcUrls("l1")).toEqual([...PUBLIC_L1_RPCS]);
    expect(rpcUrls("l2", {})).toEqual([...PUBLIC_L2_RPCS]);
  });
  it("puts the env override first and keeps the public fallbacks", () => {
    const urls = rpcUrls("l1", { VITE_L1_RPC: "https://eth-mainnet.g.alchemy.com/v2/key " });
    expect(urls[0]).toBe("https://eth-mainnet.g.alchemy.com/v2/key");
    expect(urls.slice(1)).toEqual([...PUBLIC_L1_RPCS]);
  });
  it("ignores empty or non-http overrides and de-duplicates", () => {
    expect(rpcUrls("l2", { VITE_L2_RPC: "" })).toEqual([...PUBLIC_L2_RPCS]);
    expect(rpcUrls("l2", { VITE_L2_RPC: "wss://example" })).toEqual([...PUBLIC_L2_RPCS]);
    expect(rpcUrls("l2", { VITE_L2_RPC: "not a url" })).toEqual([...PUBLIC_L2_RPCS]);
    expect(rpcUrls("l2", { VITE_L2_RPC: PUBLIC_L2_RPCS[1] })).toEqual([PUBLIC_L2_RPCS[1], PUBLIC_L2_RPCS[0], PUBLIC_L2_RPCS[2]]);
  });
});

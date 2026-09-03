/**
 * Fork-tier tests. Require two anvil forks (see scripts/forks.sh):
 *   anvil --fork-url $L1_RPC --port 8545
 *   anvil --fork-url $L2_RPC --port 9545
 * Run: npm run test:fork
 *
 * These tests are the ground-truth feedback loop: they exercise the
 * resolver against REAL mainnet state for known fixtures.
 */
import { describe, it, expect } from "vitest";
import { createPublicClient, http, parseEther } from "viem";
import { mainnet, optimism } from "viem/chains";
import { resolveRoute, UnbridgeableTokenError, L2_STANDARD_BRIDGE } from "../../src/lib/resolver.js";

const l1 = createPublicClient({ chain: mainnet, transport: http("http://127.0.0.1:8545", { timeout: 300_000, retryCount: 0 }) });
const l2 = createPublicClient({ chain: optimism, transport: http("http://127.0.0.1:9545", { timeout: 300_000, retryCount: 0 }) });

// Fixtures
const ARROW_L2 = "0x78b3C724A2F663D11373C4a1978689271895256f" as const; // legacy factory token
const ARROW_L1 = "0x736609D310B5F925531B5ad895925CB0586F6241" as const;
const OP_TOKEN = "0x4200000000000000000000000000000000000042" as const; // native L2 token, no L1 route
const USDC_BRIDGED = "0x7F5c764cBc14f9669B88837ca1490cCa17c31607" as const; // USDC.e, legacy

describe("resolveRoute: legacy factory token (ARROW)", () => {
  it("classifies ARROW as legacy and resolves its L1 pair", async () => {
    const r = await resolveRoute(l2, l1, ARROW_L2);
    expect(r.kind).toBe("legacy");
    expect(r.l1Token).toBe(ARROW_L1);
    expect(r.l2Bridge).toBe(L2_STANDARD_BRIDGE);
    expect(r.symbol).toBe("ARROW");
    expect(r.decimals).toBe(18);
  });

  it("reports L1 escrow >= a 10k withdrawal (solvency)", async () => {
    const r = await resolveRoute(l2, l1, ARROW_L2);
    expect(r.l1EscrowBalance).toBeGreaterThanOrEqual(parseEther("10000"));
  });
});

describe("resolveRoute: legacy high-liquidity token (USDC.e)", () => {
  it("resolves and matches 6 decimals on both sides", async () => {
    const r = await resolveRoute(l2, l1, USDC_BRIDGED);
    expect(r.kind).toBe("legacy");
    expect(r.decimals).toBe(6);
    expect(r.l1Decimals).toBe(6);
  });
});

describe("resolveRoute: rejections", () => {
  it("rejects an address with no code", async () => {
    await expect(
      resolveRoute(l2, l1, "0x0000000000000000000000000000000000001234"),
    ).rejects.toThrow(UnbridgeableTokenError);
  });

  it("rejects a token with no bridge interface (native OP)", async () => {
    await expect(resolveRoute(l2, l1, OP_TOKEN)).rejects.toThrow(/neither remoteToken/);
  });
});

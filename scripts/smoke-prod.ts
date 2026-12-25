/**
 * Phase 7 production smoke test. Runs the resolver against public RPCs
 * (the same defaults the deployed bundle uses) and checks the site is up.
 *
 *   SITE_URL=https://bridge.cryptoopsec.com npx tsx scripts/smoke-prod.ts
 */
import { createPublicClient, fallback, http } from "viem";
import { mainnet, optimism } from "viem/chains";
import { resolveRoute, UnbridgeableTokenError } from "../src/lib/resolver.js";
import { rpcUrls } from "../src/lib/rpc.js";
import { ARROW_L2, ARROW_L1, USDC_E_L2, OP_TOKEN, KNOWN_WITHDRAWAL } from "../test/fixtures.js";
import { findWithdrawals } from "../src/lib/withdrawals.js";

const env = { VITE_L1_RPC: process.env.VITE_L1_RPC, VITE_L2_RPC: process.env.VITE_L2_RPC };
const l1 = createPublicClient({ chain: mainnet, transport: fallback(rpcUrls("l1", env).map((u) => http(u))) });
const l2 = createPublicClient({ chain: optimism, transport: fallback(rpcUrls("l2", env).map((u) => http(u))) });
const SITE_URL = process.env.SITE_URL ?? "https://bridge.cryptoopsec.com";

let failed = 0;
async function check(name: string, fn: () => Promise<string>) {
  try {
    console.log(`PASS ${name}: ${await fn()}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

await check("resolve ARROW", async () => {
  const r = await resolveRoute(l2, l1, ARROW_L2);
  if (r.l1Token !== ARROW_L1 || r.kind !== "legacy") throw new Error(`unexpected ${r.kind} ${r.l1Token}`);
  return `legacy -> ${r.l1Token}`;
});
await check("resolve USDC.e", async () => {
  const r = await resolveRoute(l2, l1, USDC_E_L2);
  if (r.decimals !== 6 || r.l1Decimals !== 6) throw new Error("decimals");
  return `${r.symbol} 6/6 decimals`;
});
await check("reject OP token", async () => {
  try {
    await resolveRoute(l2, l1, OP_TOKEN);
  } catch (e) {
    if (e instanceof UnbridgeableTokenError && /neither remoteToken/.test(e.message)) return "rejected with the expected message";
    throw e;
  }
  throw new Error("OP token was not rejected");
});
await check("track: known historical withdrawal is discoverable", async () => {
  const found = await findWithdrawals(l2, KNOWN_WITHDRAWAL.from, { fromBlock: KNOWN_WITHDRAWAL.l2Block - 50n, toBlock: KNOWN_WITHDRAWAL.l2Block + 50n });
  if (!found.some((f) => f.l2TxHash === KNOWN_WITHDRAWAL.l2TxHash)) throw new Error("not found");
  return KNOWN_WITHDRAWAL.l2TxHash;
});
await check(`site ${SITE_URL}`, async () => {
  const res = await fetch(SITE_URL, { redirect: "follow" });
  const html = await res.text();
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (!/<title>[^<]*CryptoOpsec Bridge<\/title>/.test(html)) throw new Error("title missing");
  return `HTTP 200, title ok`;
});

process.exit(failed ? 1 : 0);

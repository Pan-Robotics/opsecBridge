/**
 * Phase 5 rehearsal against the two anvil forks (scripts/forks.sh):
 *   (a) resolve ARROW
 *   (b) impersonate a real holder
 *   (c) withdraw 1 ARROW via buildWithdrawTx
 *   (d) assert the burn and the WithdrawalInitiated log
 *   (e) findWithdrawals locates the new withdrawal
 *   (f) getStatus reports waiting-to-prove
 * Exit 0 with one line per step, non-zero on the first failed assertion.
 *
 *   npx tsx scripts/e2e-fork.ts
 */
import {
  createPublicClient,
  createTestClient,
  http,
  parseEther,
  encodeFunctionData,
  decodeEventLog,
  erc20Abi,
  type Hex,
} from "viem";
import { mainnet, optimism } from "viem/chains";
import { publicActionsL1 } from "viem/op-stack";
import { resolveRoute } from "../src/lib/resolver.js";
import { buildWithdrawTx, findWithdrawals, getStatus, L2_STANDARD_BRIDGE_ABI } from "../src/lib/withdrawals.js";
import { formatAmount } from "../src/lib/format.js";
import { ARROW_L2, ARROW_L1, ARROW_HOLDER, L1_FORK_RPC, L2_FORK_RPC, L2_STANDARD_BRIDGE } from "../test/fixtures.js";

/** anvil answers forked reads by fetching storage upstream; dispute-game scans take minutes cold. */
const FORK_HTTP = { timeout: 300_000, retryCount: 0 } as const;

const l1 = createPublicClient({ chain: mainnet, transport: http(L1_FORK_RPC, FORK_HTTP) }).extend(publicActionsL1());
const l2 = createPublicClient({ chain: optimism, transport: http(L2_FORK_RPC, FORK_HTTP) });
const anvil = createTestClient({ mode: "anvil", chain: optimism, transport: http(L2_FORK_RPC, FORK_HTTP) });

let step = 0;
function ok(msg: string) {
  console.log(`[${String.fromCharCode(97 + step++)}] ${msg}`);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  // (a) resolve
  const route = await resolveRoute(l2, l1, ARROW_L2);
  assert(route.kind === "legacy" && route.l1Token === ARROW_L1, "ARROW resolves as legacy with the expected L1 pair");
  ok(`resolved ${route.symbol}: ${route.kind}, L1 ${route.l1Token}, escrow ${formatAmount(route.l1EscrowBalance, route.decimals)} ${route.l1Symbol}`);

  // (b) impersonate
  await anvil.impersonateAccount({ address: ARROW_HOLDER });
  await anvil.setBalance({ address: ARROW_HOLDER, value: parseEther("1") });
  const before = await l2.readContract({ address: ARROW_L2, abi: erc20Abi, functionName: "balanceOf", args: [ARROW_HOLDER] });
  assert(before >= parseEther("1"), "holder has at least 1 ARROW");
  ok(`impersonating ${ARROW_HOLDER} (balance ${formatAmount(before, 18)} ARROW)`);

  // (c) withdraw 1 ARROW
  const amount = parseEther("1");
  const tx = buildWithdrawTx(route, ARROW_HOLDER, amount);
  const hash = await anvil.sendUnsignedTransaction({
    from: ARROW_HOLDER,
    to: tx.address,
    data: encodeFunctionData({ abi: tx.abi, functionName: tx.functionName, args: tx.args }),
    gas: 500_000n,
  });
  const receipt = await l2.waitForTransactionReceipt({ hash });
  assert(receipt.status === "success", "withdrawTo succeeded");
  ok(`withdrawTo sent: ${hash} (block ${receipt.blockNumber})`);

  // (d) burn + log
  const after = await l2.readContract({ address: ARROW_L2, abi: erc20Abi, functionName: "balanceOf", args: [ARROW_HOLDER] });
  assert(before - after === amount, `balance dropped by exactly 1 ARROW (got ${before - after})`);
  const initiated = receipt.logs
    .filter((l) => l.address.toLowerCase() === L2_STANDARD_BRIDGE.toLowerCase())
    .map((l) => {
      try {
        return decodeEventLog({ abi: L2_STANDARD_BRIDGE_ABI, eventName: "WithdrawalInitiated", topics: l.topics as [Hex, ...Hex[]], data: l.data });
      } catch {
        return null;
      }
    })
    .find(Boolean);
  assert(initiated, "WithdrawalInitiated log present");
  assert(initiated.args._l1Token === ARROW_L1 && initiated.args._l2Token === ARROW_L2, "log token pair matches");
  assert(initiated.args._to === ARROW_HOLDER && initiated.args._amount === amount, "log recipient and amount match");
  ok(`burned 1 ARROW; WithdrawalInitiated(l1=${initiated.args._l1Token}, to=${initiated.args._to}, amount=${initiated.args._amount})`);

  // (e) discovery
  const found = await findWithdrawals(l2, ARROW_HOLDER, { fromBlock: receipt.blockNumber - 5n, toBlock: receipt.blockNumber });
  const hit = found.find((f) => f.l2TxHash === hash);
  assert(hit, "findWithdrawals located the new withdrawal");
  assert(hit.amount === amount && hit.l2Token === ARROW_L2, "found entry matches token and amount");
  ok(`findWithdrawals found it in block ${hit.blockNumber}`);

  // (f) status
  const status = await getStatus(l1, l2, hash);
  assert(status.stage === "waiting-to-prove", `stage is waiting-to-prove (got ${status.stage})`);
  assert(status.transfer?.amount === amount, "status carries the decoded transfer");
  ok(`getStatus: ${status.stage}, ~${status.secondsRemaining ?? "?"}s until provable, withdrawalHash ${status.withdrawal.withdrawalHash}`);

  console.log("E2E rehearsal passed.");
}

main().catch((e) => {
  console.error(e instanceof Error ? (e.stack ?? e.message) : e);
  process.exit(1);
});

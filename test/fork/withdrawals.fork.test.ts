/**
 * Fork-tier tests for the withdrawal lifecycle. Require scripts/forks.sh.
 *
 * Ground truth against real chain state:
 *   1. withdrawTo from an impersonated ARROW holder burns and emits correctly
 *   2. findWithdrawals locates a pinned historical withdrawal
 *   3. getStatus reports "finalized" for a pinned finalized withdrawal
 *   4. getStatus reports "waiting-to-prove" for a withdrawal newer than any dispute game
 */
import { describe, it, expect, beforeAll } from "vitest";
import {
  createPublicClient,
  createTestClient,
  http,
  parseEther,
  encodeFunctionData,
  decodeEventLog,
  erc20Abi,
  type Hash,
  type Hex,
} from "viem";
import { mainnet, optimism } from "viem/chains";
import { publicActionsL1, getWithdrawals } from "viem/op-stack";
import {
  buildWithdrawTx,
  findWithdrawals,
  getStatus,
  getProofSubmitter,
  parseBridgeTransfer,
  selectCandidateGames,
  findProvableGame,
  L2_STANDARD_BRIDGE_ABI,
  OPTIMISM_PORTAL,
} from "../../src/lib/withdrawals.js";
import { resolveRoute } from "../../src/lib/resolver.js";
import {
  L1_FORK_RPC,
  L2_FORK_RPC,
  ARROW_L2,
  ARROW_L1,
  ARROW_HOLDER,
  L2_STANDARD_BRIDGE,
  FINALIZED_WITHDRAWAL,
  KNOWN_WITHDRAWAL,
} from "../fixtures.js";

/** anvil answers forked reads by fetching storage upstream; dispute-game scans take minutes cold. */
const FORK_HTTP = { timeout: 300_000, retryCount: 0 } as const;

const l1 = createPublicClient({ chain: mainnet, transport: http(L1_FORK_RPC, FORK_HTTP) }).extend(publicActionsL1());
const l2 = createPublicClient({ chain: optimism, transport: http(L2_FORK_RPC, FORK_HTTP) });
const anvil = createTestClient({ mode: "anvil", chain: optimism, transport: http(L2_FORK_RPC, FORK_HTTP) });

describe("constants come from viem/chains", () => {
  it("portal address matches OP Mainnet", () => {
    expect(OPTIMISM_PORTAL).toBe("0xbEb5Fc579115071764c7423A4f12eDde41f106Ed");
  });
});

describe("withdrawTo on the OP fork (impersonated ARROW holder)", () => {
  const amount = parseEther("1");
  const recipient = ARROW_HOLDER;
  let txHash: Hash;
  let before: bigint;

  beforeAll(async () => {
    await anvil.impersonateAccount({ address: ARROW_HOLDER });
    await anvil.setBalance({ address: ARROW_HOLDER, value: parseEther("1") });
    before = await l2.readContract({ address: ARROW_L2, abi: erc20Abi, functionName: "balanceOf", args: [ARROW_HOLDER] });
    expect(before).toBeGreaterThanOrEqual(amount);

    const route = await resolveRoute(l2, l1, ARROW_L2);
    const tx = buildWithdrawTx(route, recipient, amount);
    txHash = await anvil.sendUnsignedTransaction({
      from: ARROW_HOLDER,
      to: tx.address,
      data: encodeFunctionData({ abi: tx.abi, functionName: tx.functionName, args: tx.args }),
      gas: 500_000n,
    });
  });

  it("succeeds and burns exactly the amount", async () => {
    const receipt = await l2.waitForTransactionReceipt({ hash: txHash });
    expect(receipt.status).toBe("success");
    const after = await l2.readContract({ address: ARROW_L2, abi: erc20Abi, functionName: "balanceOf", args: [ARROW_HOLDER] });
    expect(before - after).toBe(amount);
  });

  it("emits WithdrawalInitiated with the resolved L1/L2 pair, recipient and amount", async () => {
    const receipt = await l2.getTransactionReceipt({ hash: txHash });
    const bridgeLogs = receipt.logs.filter((l) => l.address.toLowerCase() === L2_STANDARD_BRIDGE.toLowerCase());
    const initiated = bridgeLogs
      .map((l) => {
        try {
          return decodeEventLog({ abi: L2_STANDARD_BRIDGE_ABI, eventName: "WithdrawalInitiated", topics: l.topics as [Hex, ...Hex[]], data: l.data });
        } catch {
          return null;
        }
      })
      .find(Boolean);
    expect(initiated).toBeTruthy();
    expect(initiated!.args._l1Token).toBe(ARROW_L1);
    expect(initiated!.args._l2Token).toBe(ARROW_L2);
    expect(initiated!.args._from).toBe(ARROW_HOLDER);
    expect(initiated!.args._to).toBe(recipient);
    expect(initiated!.args._amount).toBe(amount);

    const transfer = parseBridgeTransfer(receipt.logs);
    expect(transfer).toMatchObject({ l2Token: ARROW_L2, l1Token: ARROW_L1, to: recipient, amount });
    expect(getWithdrawals(receipt)).toHaveLength(1);
  });

  it("is discoverable via findWithdrawals in its own block", async () => {
    const receipt = await l2.getTransactionReceipt({ hash: txHash });
    const found = await findWithdrawals(l2, ARROW_HOLDER, { fromBlock: receipt.blockNumber, toBlock: receipt.blockNumber });
    expect(found.map((f) => f.l2TxHash)).toContain(txHash);
    expect(found[0]).toMatchObject({ l2Token: ARROW_L2, l1Token: ARROW_L1, amount });
  });

  it("reports waiting-to-prove with a countdown (no dispute game covers the fork head yet)", async () => {
    const s = await getStatus(l1, l2, txHash);
    expect(s.stage).toBe("waiting-to-prove");
    expect(s.action).toBeUndefined();
    expect(typeof s.secondsRemaining).toBe("number");
    expect(s.transfer?.amount).toBe(amount);
    expect(await getProofSubmitter(l1, s.withdrawal.withdrawalHash)).toBeNull();
  });
});

describe("findWithdrawals on historical state", () => {
  it("locates the pinned KNOWN_WITHDRAWAL in a narrow window", async () => {
    const found = await findWithdrawals(l2, KNOWN_WITHDRAWAL.from, {
      fromBlock: KNOWN_WITHDRAWAL.l2Block - 50n,
      toBlock: KNOWN_WITHDRAWAL.l2Block + 50n,
    });
    const hit = found.find((f) => f.l2TxHash === KNOWN_WITHDRAWAL.l2TxHash);
    expect(hit).toBeTruthy();
    expect(hit).toMatchObject({
      blockNumber: KNOWN_WITHDRAWAL.l2Block,
      l2Token: KNOWN_WITHDRAWAL.l2Token,
      l1Token: KNOWN_WITHDRAWAL.l1Token,
      to: KNOWN_WITHDRAWAL.to,
      amount: KNOWN_WITHDRAWAL.amount,
    });
  });

  it("chunks a range wider than one request and reports progress", async () => {
    const ranges: [bigint, bigint][] = [];
    const found = await findWithdrawals(l2, KNOWN_WITHDRAWAL.from, {
      fromBlock: KNOWN_WITHDRAWAL.l2Block - 150n,
      toBlock: KNOWN_WITHDRAWAL.l2Block + 149n,
      chunkSize: 100n,
      onProgress: (a, b) => ranges.push([a, b]),
    });
    expect(ranges).toHaveLength(3);
    expect(ranges[0]![1]).toBe(KNOWN_WITHDRAWAL.l2Block + 149n);
    expect(ranges[2]![0]).toBe(KNOWN_WITHDRAWAL.l2Block - 150n);
    expect(found.some((f) => f.l2TxHash === KNOWN_WITHDRAWAL.l2TxHash)).toBe(true);
  });
});

describe("getStatus on a historical finalized withdrawal", () => {
  it("returns finalized with no action and the decoded transfer", async () => {
    const s = await getStatus(l1, l2, FINALIZED_WITHDRAWAL.l2TxHash);
    expect(s.stage).toBe("finalized");
    expect(s.action).toBeUndefined();
    expect(s.secondsRemaining).toBeUndefined();
    expect(s.withdrawal.withdrawalHash).toBe(FINALIZED_WITHDRAWAL.withdrawalHash);
    expect(s.l2BlockNumber).toBe(FINALIZED_WITHDRAWAL.l2Block);
    expect(s.transfer).toMatchObject({
      l2Token: FINALIZED_WITHDRAWAL.l2Token,
      l1Token: FINALIZED_WITHDRAWAL.l1Token,
      to: FINALIZED_WITHDRAWAL.to,
      amount: FINALIZED_WITHDRAWAL.amount,
    });
  });

  it("records the pinned proof submitter on the portal", async () => {
    expect(await getProofSubmitter(l1, FINALIZED_WITHDRAWAL.withdrawalHash)).toBe(FINALIZED_WITHDRAWAL.proofSubmitter);
    const s = await getStatus(l1, l2, FINALIZED_WITHDRAWAL.l2TxHash);
    expect(s.stage).toBe("finalized");
  });
});

describe("dispute-game selection against real games", () => {
  it("never selects a game claiming a block beyond the L2 head, and verifies a real one against L2 state", async () => {
    const [games, head] = await Promise.all([l1.getGames({ targetChain: optimism, limit: 100 }), l2.getBlockNumber()]);
    expect(games.length).toBeGreaterThan(10);
    const junk = games.filter((g) => g.l2BlockNumber > head);
    const legit = games.filter((g) => g.l2BlockNumber <= head);
    expect(legit.length).toBeGreaterThan(5);
    // nothing covers a block newer than every legitimate game, whatever junk exists
    const newest = legit.reduce((a, b) => (a.l2BlockNumber > b.l2BlockNumber ? a : b));
    expect(selectCandidateGames(games, newest.l2BlockNumber + 1n, head)).toEqual([]);
    expect(selectCandidateGames(games, newest.l2BlockNumber + 1n, head).some((g) => junk.includes(g))).toBe(false);
    // a block just before the newest legitimate game is covered by it, and its root claim checks out
    const g = await findProvableGame(l2, games, newest.l2BlockNumber - 1n, head, 3);
    expect(g).not.toBeNull();
    expect(g!.l2BlockNumber).toBeGreaterThanOrEqual(newest.l2BlockNumber - 1n);
    expect(g!.verified).toBe(true);
  }, 300_000);
});

/**
 * Fork-tier tests for the withdrawal lifecycle. Require scripts/forks.sh.
 *
 * Ground truth against real chain state:
 *   1. withdrawTo from an impersonated ARROW holder burns and emits correctly
 *   2. findWithdrawals locates a pinned historical withdrawal
 *   3. getStatus reports "finalized" for a pinned finalized withdrawal
 *   4. getStatus reports "waiting-to-prove" for a withdrawal newer than any dispute game
 *   5. dispute-game selection holds against today's real games (super roots since Sep 2026)
 *   6. a real post-switch withdrawal is covered by a verified game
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
  parseAbi,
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
  sequenceOf,
  superRootOutputRoot,
  computeOutputRoot,
  listRecentGames,
  L2_STANDARD_BRIDGE_ABI,
  OPTIMISM_PORTAL,
  type L2Point,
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
  PROVABLE_WITHDRAWAL,
  SUPER_GAME_20098,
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
  it("never selects a game claiming a sequence beyond the L2 head, and verifies a real one against L2 state", async () => {
    const [games, headNumber] = await Promise.all([listRecentGames(l1, 200), l2.getBlockNumber()]);
    const headBlock = await l2.getBlock({ blockNumber: headNumber });
    const head: L2Point = { blockNumber: headNumber, timestamp: headBlock.timestamp };
    // the respected type switched to 9 on 2026-09-24, so only hours' worth of games exist at first
    expect(games.length).toBeGreaterThanOrEqual(3);
    const legit = games.filter((g) => g.l2BlockNumber <= sequenceOf(g, head));
    const junk = games.filter((g) => !legit.includes(g));
    expect(legit.length).toBeGreaterThanOrEqual(3);
    const newest = legit.reduce((a, b) => (a.l2BlockNumber > b.l2BlockNumber ? a : b));
    // OP Mainnet has been on super roots (game type 9, timestamp sequencing) since Sep 2026
    expect(newest.usesSuperRoots).toBe(true);
    // a withdrawal newer than every legitimate game is uncovered, whatever junk exists
    const beyond: L2Point = { blockNumber: head.blockNumber, timestamp: newest.l2BlockNumber + 2n };
    expect(selectCandidateGames(games, beyond, head)).toEqual([]);
    const everything = selectCandidateGames(games, { blockNumber: 0n, timestamp: 0n }, head);
    expect(junk.some((g) => everything.includes(g))).toBe(false);
    // a withdrawal just before the newest legitimate game is covered by it, and its committed root checks out
    const before: L2Point = { blockNumber: 0n, timestamp: newest.l2BlockNumber - 2n };
    const g = await findProvableGame(l2, games, before, head, { verify: 3, l1 });
    expect(g).not.toBeNull();
    expect(g!.verified).toBe(true);
    expect(g!.usesSuperRoots).toBe(true);
    const proofBlock = await l2.getBlock({ blockNumber: g!.proofBlockNumber });
    expect(proofBlock.timestamp).toBe(g!.l2BlockNumber);
  }, 300_000);
});

describe("super-root era: a real ARROW withdrawal initiated 2026-09-24", () => {
  it("is covered by a verified game and never reports waiting-to-prove", async () => {
    const s = await getStatus(l1, l2, PROVABLE_WITHDRAWAL.l2TxHash);
    expect(s.stage).not.toBe("waiting-to-prove");
    expect(s.withdrawal.withdrawalHash).toBe(PROVABLE_WITHDRAWAL.withdrawalHash);
    expect(s.l2BlockNumber).toBe(PROVABLE_WITHDRAWAL.l2Block);
    expect(s.transfer).toMatchObject({
      l2Token: PROVABLE_WITHDRAWAL.l2Token,
      l1Token: PROVABLE_WITHDRAWAL.l1Token,
      to: PROVABLE_WITHDRAWAL.to,
      amount: PROVABLE_WITHDRAWAL.amount,
    });
    if (s.stage === "ready-to-prove") {
      expect(s.action).toBe("prove");
      expect(s.game?.verified).toBe(true);
      expect(s.game?.usesSuperRoots).toBe(true);
      const b = await l2.getBlock({ blockNumber: s.game!.proofBlockNumber });
      expect(b.timestamp).toBe(s.game!.l2BlockNumber);
      expect(s.game!.l2BlockNumber).toBeGreaterThanOrEqual(PROVABLE_WITHDRAWAL.l2Timestamp);
    }
  }, 300_000);

  it("decodes SUPER_GAME_20098's per-chain root exactly as the game contract and L2 state do", async () => {
    const g = { rootClaim: SUPER_GAME_20098.rootClaim, extraData: SUPER_GAME_20098.extraData, l2BlockNumber: SUPER_GAME_20098.l2Timestamp };
    expect(superRootOutputRoot(g, 10n)).toBe(SUPER_GAME_20098.outputRoot);
    const onChain = await l1.readContract({
      address: SUPER_GAME_20098.proxy,
      abi: parseAbi(["function rootClaimByChainId(uint256) view returns (bytes32)"]),
      functionName: "rootClaimByChainId",
      args: [10n],
    });
    expect(onChain).toBe(SUPER_GAME_20098.outputRoot);
    const b = await l2.getBlock({ blockNumber: SUPER_GAME_20098.l2Block });
    expect(b.timestamp).toBe(SUPER_GAME_20098.l2Timestamp);
    // Recomputing the output root needs eth_getProof at a block that ages out of
    // public proof windows; verified 2026-09-24 against mainnet.optimism.io. The
    // selection test above recomputes a fresh game's root every run.
    let recomputed: string | undefined;
    try {
      recomputed = await computeOutputRoot(l2, SUPER_GAME_20098.l2Block);
    } catch (e) {
      console.warn(`skipping output-root recomputation for block ${SUPER_GAME_20098.l2Block}: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
    if (recomputed !== undefined) expect(recomputed).toBe(SUPER_GAME_20098.outputRoot);
  }, 300_000);
});

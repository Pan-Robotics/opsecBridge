import { describe, it, expect } from "vitest";
import { getAddress, keccak256, pad, toHex, zeroAddress, type Address, type Hash, type Hex, type TransactionReceipt } from "viem";
import {
  buildWithdrawTx,
  getStatus,
  mapStatus,
  prove,
  sequenceOf,
  selectCandidateGames,
  estimateTimeToProve,
  decodeSuperRoot,
  superRootOutputRoot,
  gameProxyAddress,
  packGameMetadata,
  listRecentGames,
  findL2BlockAtTimestamp,
  computeOutputRoot,
  findProvableGame,
  classifyCheckRevert,
  revertInfo,
  L2_STANDARD_BRIDGE_ABI,
  WITHDRAW_MIN_GAS_LIMIT,
  NotAWithdrawalError,
  NotReadyError,
  WithdrawalStatusError,
  type GameInfo,
  type L2Point,
  type WithdrawalStage,
  type L1StatusReader,
  type L2StatusReader,
} from "../../src/lib/withdrawals.js";
import { L2_STANDARD_BRIDGE, ARROW_L2, FINALIZED_WITHDRAWAL, SUPER_GAME_20098 } from "../fixtures.js";

const TO = "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as const;
const NOW = 1_800_000_000;
const CHAIN10 = 10n;

/** Synthetic L2 clock matching OP Mainnet: block 157338225 has timestamp 1790275227, 2s blocks. */
const tsOf = (n: bigint) => 1_475_598_777n + 2n * n;
const pt = (n: bigint): L2Point => ({ blockNumber: n, timestamp: tsOf(n) });

describe("buildWithdrawTx", () => {
  it("targets the L2StandardBridge.withdrawTo with 200k min gas and empty data", () => {
    const tx = buildWithdrawTx({ l2Token: ARROW_L2, l2Bridge: L2_STANDARD_BRIDGE }, TO, 10n ** 18n);
    expect(tx.address).toBe(L2_STANDARD_BRIDGE);
    expect(tx.functionName).toBe("withdrawTo");
    expect(tx.args).toEqual([ARROW_L2, TO, 10n ** 18n, WITHDRAW_MIN_GAS_LIMIT, "0x"]);
    expect(tx.abi).toBe(L2_STANDARD_BRIDGE_ABI);
    expect(WITHDRAW_MIN_GAS_LIMIT).toBe(200_000);
  });
  it("checksums the recipient", () => {
    const tx = buildWithdrawTx({ l2Token: ARROW_L2, l2Bridge: L2_STANDARD_BRIDGE }, TO.toLowerCase() as `0x${string}`, 1n);
    expect(tx.args[1]).toBe(TO);
  });
  it("rejects zero amount, zero recipient and malformed recipient", () => {
    const route = { l2Token: ARROW_L2, l2Bridge: L2_STANDARD_BRIDGE };
    expect(() => buildWithdrawTx(route, TO, 0n)).toThrow(/positive/i);
    expect(() => buildWithdrawTx(route, "0x0000000000000000000000000000000000000000", 1n)).toThrow(/zero address/i);
    expect(() => buildWithdrawTx(route, "0x1234" as `0x${string}`, 1n)).toThrow(/address/i);
  });
  it("refuses a route whose bridge is not the standard bridge", () => {
    expect(() =>
      buildWithdrawTx({ l2Token: ARROW_L2, l2Bridge: "0x1111111111111111111111111111111111111111" }, TO, 1n),
    ).toThrow(/standard bridge/i);
  });
});

const withdrawal = {
  sender: TO, target: TO, value: 0n, gasLimit: 200000n, data: "0x", nonce: 1n,
  withdrawalHash: FINALIZED_WITHDRAWAL.withdrawalHash,
} as const;
const base = { withdrawal, l2TxHash: FINALIZED_WITHDRAWAL.l2TxHash, l2BlockNumber: 1n };

describe("mapStatus", () => {
  it("carries countdown only for waiting stages, readyAt derived from now", () => {
    const w = mapStatus("waiting-to-prove", { seconds: 3600 }, base, NOW);
    expect(w).toMatchObject({ stage: "waiting-to-prove", secondsRemaining: 3600, readyAt: NOW + 3600 });
    const f = mapStatus("waiting-to-finalize", { seconds: 86400 * 6, timestamp: 123 }, base, NOW);
    expect(f.secondsRemaining).toBe(86400 * 6);
    expect(f.readyAt).toBe(NOW + 86400 * 6);
    for (const s of ["ready-to-prove", "ready-to-finalize", "finalized"] as WithdrawalStage[]) {
      const r = mapStatus(s, undefined, base, NOW);
      expect(r.stage).toBe(s);
      expect(r.secondsRemaining).toBeUndefined();
      expect(r.readyAt).toBeUndefined();
    }
  });
  it("clamps negative countdowns to zero", () => {
    expect(mapStatus("waiting-to-finalize", { seconds: -5 }, base, NOW).secondsRemaining).toBe(0);
  });
  it("exposes the action available at each stage", () => {
    expect(mapStatus("ready-to-prove", undefined, base).action).toBe("prove");
    expect(mapStatus("ready-to-finalize", undefined, base).action).toBe("finalize");
    expect(mapStatus("waiting-to-prove", { seconds: 1 }, base).action).toBeUndefined();
    expect(mapStatus("finalized", undefined, base).action).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Synthetic games. Legacy: one per hour, 1800 blocks apart, newest first, plus a
// junk game claiming a timestamp-sized block. Super: one per hour, sequence is
// an L2 timestamp, extraData is the super-root preimage.
// ---------------------------------------------------------------------------
const HEAD = 156_427_350n;
const HEAD_PT = pt(HEAD);
const game = (index: number, l2BlockNumber: bigint, timestamp: number, rootClaim: Hex = `0x${index.toString(16).padStart(64, "0")}`): GameInfo => ({
  index: BigInt(index), l2BlockNumber, timestamp: BigInt(timestamp), rootClaim, usesSuperRoots: false,
});
const GAMES: GameInfo[] = [
  game(19585, 156_425_914n, NOW - 600),
  game(19584, 156_423_987n, NOW - 600 - 3612),
  game(19583, 156_422_274n, NOW - 600 - 3612 - 3624),
  game(19582, 156_420_500n, NOW - 600 - 3612 - 3624 - 3600),
];
const JUNK = game(19565, 1_788_379_214n, NOW - 80_000);

function superGame(index: number, l2Timestamp: bigint, createdAt: number, outputRoot: Hex, chainId = CHAIN10): GameInfo {
  const extraData = `0x01${l2Timestamp.toString(16).padStart(16, "0")}${chainId.toString(16).padStart(64, "0")}${outputRoot.slice(2)}` as Hex;
  return {
    index: BigInt(index), l2BlockNumber: l2Timestamp, timestamp: BigInt(createdAt), rootClaim: keccak256(extraData),
    extraData, metadata: `0x${"00".repeat(32)}`, usesSuperRoots: true,
  };
}
/** Hourly super games ending 20 minutes before the head, newest first. Root claims are placeholders unless given. */
const T0 = tsOf(HEAD) - 1200n;
const SUPER: GameInfo[] = [
  superGame(20100, T0, NOW - 600, `0x${"a1".repeat(32)}`),
  superGame(20099, T0 - 3600n, NOW - 600 - 3612, `0x${"a2".repeat(32)}`),
  superGame(20098, T0 - 7200n, NOW - 600 - 3612 - 3624, `0x${"a3".repeat(32)}`),
  superGame(20097, T0 - 10800n, NOW - 600 - 3612 - 3624 - 3600, `0x${"a4".repeat(32)}`),
];
const SUPER_JUNK = superGame(20090, tsOf(HEAD) + 10_000n, NOW - 100, `0x${"ff".repeat(32)}`);

describe("sequenceOf / selectCandidateGames", () => {
  it("legacy games sequence by block number: drop games beyond the head and below the withdrawal", () => {
    const all = [...GAMES, JUNK];
    expect(sequenceOf(GAMES[0]!, pt(5n))).toBe(5n);
    expect(selectCandidateGames(all, pt(156_427_000n), HEAD_PT)).toEqual([]);
    expect(selectCandidateGames(all, pt(156_423_000n), HEAD_PT).map((g) => g.index)).toEqual([19585n, 19584n]);
    expect(selectCandidateGames(all, pt(156_423_987n), HEAD_PT).map((g) => g.index)).toEqual([19585n, 19584n]);
  });
  it("super games sequence by timestamp: drop games beyond the head time and before the withdrawal time", () => {
    const all = [...SUPER, SUPER_JUNK];
    expect(sequenceOf(SUPER[0]!, pt(5n))).toBe(tsOf(5n));
    // a withdrawal 10 minutes before the head: no game reaches it
    expect(selectCandidateGames(all, { blockNumber: HEAD - 300n, timestamp: tsOf(HEAD) - 600n }, HEAD_PT)).toEqual([]);
    // a withdrawal two hours before T0 is covered by the two newest games plus 20098 exactly
    const point = { blockNumber: 0n, timestamp: T0 - 7200n };
    expect(selectCandidateGames(all, point, HEAD_PT).map((g) => g.index)).toEqual([20100n, 20099n, 20098n]);
    expect(selectCandidateGames(all, point, HEAD_PT)).not.toContain(SUPER_JUNK);
  });
  it("orders newest first regardless of input order", () => {
    expect(selectCandidateGames([...GAMES].reverse(), pt(0n), HEAD_PT)[0]!.index).toBe(19585n);
    expect(selectCandidateGames([...SUPER].reverse(), { blockNumber: 0n, timestamp: 0n }, HEAD_PT)[0]!.index).toBe(20100n);
  });
});

describe("estimateTimeToProve", () => {
  it("legacy: projects the next game from the median cadence, ignoring junk games", () => {
    const t = estimateTimeToProve([...GAMES, JUNK], pt(156_427_000n), HEAD_PT, NOW);
    expect(t.seconds).toBe(3612 - 600);
    expect(t.timestamp).toBe(NOW - 600 + 3612);
  });
  it("legacy: needs several games when the withdrawal is far ahead", () => {
    const t = estimateTimeToProve(GAMES, pt(156_425_914n + 4000n), HEAD_PT, NOW);
    expect(t.seconds).toBe(3 * 3612 - 600);
  });
  it("super: projects in seconds of L2 time, ignoring junk games", () => {
    const one = estimateTimeToProve([...SUPER, SUPER_JUNK], { blockNumber: 0n, timestamp: T0 + 100n }, HEAD_PT, NOW);
    expect(one.seconds).toBe(3612 - 600);
    const three = estimateTimeToProve(SUPER, { blockNumber: 0n, timestamp: T0 + 7300n }, HEAD_PT, NOW);
    expect(three.seconds).toBe(3 * 3612 - 600);
  });
  it("falls back to an hour with no history and to zero when already covered", () => {
    expect(estimateTimeToProve([], pt(1n), HEAD_PT, NOW)).toEqual({ seconds: 3600, timestamp: NOW + 3600 });
    expect(estimateTimeToProve(GAMES, pt(156_425_000n), HEAD_PT, NOW).seconds).toBe(0);
    expect(estimateTimeToProve(SUPER, { blockNumber: 0n, timestamp: T0 - 1n }, HEAD_PT, NOW).seconds).toBe(0);
  });
});

describe("super root decoding (real game 20098)", () => {
  const g = { rootClaim: SUPER_GAME_20098.rootClaim, extraData: SUPER_GAME_20098.extraData, l2BlockNumber: SUPER_GAME_20098.l2Timestamp };
  it("decodes the preimage: version 1, timestamp, one chain", () => {
    const d = decodeSuperRoot(SUPER_GAME_20098.extraData)!;
    expect(d.version).toBe(1);
    expect(d.timestamp).toBe(SUPER_GAME_20098.l2Timestamp);
    expect(d.outputRoots).toEqual([{ chainId: 10n, outputRoot: SUPER_GAME_20098.outputRoot }]);
  });
  it("returns the per-chain root only when keccak(extraData) is the root claim and the chain is present", () => {
    expect(superRootOutputRoot(g, 10n)).toBe(SUPER_GAME_20098.outputRoot);
    expect(superRootOutputRoot(g, 11n)).toBeNull();
    expect(superRootOutputRoot({ ...g, rootClaim: `0x${"00".repeat(32)}` }, 10n)).toBeNull();
    expect(superRootOutputRoot({ ...g, l2BlockNumber: g.l2BlockNumber + 1n }, 10n)).toBeNull();
    expect(superRootOutputRoot({ ...g, extraData: undefined }, 10n)).toBeNull();
  });
  it("rejects malformed preimages", () => {
    expect(decodeSuperRoot("0x")).toBeNull();
    expect(decodeSuperRoot(`0x02${SUPER_GAME_20098.extraData.slice(4)}`)).toBeNull();
    expect(decodeSuperRoot(SUPER_GAME_20098.extraData.slice(0, -2) as Hex)).toBeNull();
    expect(decodeSuperRoot(pad(toHex(SUPER_GAME_20098.l2Timestamp)))).toBeNull(); // legacy extraData: just the sequence number
  });
  it("extracts the proxy address from viem's packed metadata", () => {
    const metadata = `0x${"00000009"}${SUPER_GAME_20098.createdAt.toString(16).padStart(16, "0")}${SUPER_GAME_20098.proxy.slice(2)}` as Hex;
    expect(metadata.length).toBe(66);
    expect(gameProxyAddress(metadata)).toBe(SUPER_GAME_20098.proxy);
  });
});

/** L2 stub: 2s blocks on the synthetic clock; state yields a deterministic output root per block. */
function l2Stub(receipt: TransactionReceipt, opts: { proof?: "ok" | "unsupported"; head?: bigint } = {}): L2StatusReader {
  return {
    getTransactionReceipt: async () => receipt,
    getBlockNumber: async () => opts.head ?? HEAD,
    getBlock: async ({ blockNumber }) => ({
      hash: `0x${blockNumber.toString(16).padStart(64, "a")}`,
      stateRoot: `0x${"11".repeat(32)}`,
      timestamp: tsOf(blockNumber),
    }),
    getProof: async () => {
      if (opts.proof === "unsupported") throw new Error("Invalid parameters were provided to the RPC method.");
      return { storageHash: `0x${"22".repeat(32)}` };
    },
  };
}

describe("findL2BlockAtTimestamp", () => {
  const l2 = l2Stub(receiptWithWithdrawal());
  it("finds the block carrying an exact timestamp from the 2s estimate", async () => {
    const b = await findL2BlockAtTimestamp(l2, tsOf(156_300_000n), HEAD_PT);
    expect(b.number).toBe(156_300_000n);
    expect(b.timestamp).toBe(tsOf(156_300_000n));
  });
  it("bisects when the estimate is off", async () => {
    const skewedHead: L2Point = { blockNumber: HEAD, timestamp: tsOf(HEAD) + 5000n }; // head clock lies by 5000s
    const b = await findL2BlockAtTimestamp(l2, tsOf(156_300_000n), skewedHead);
    expect(b.number).toBe(156_300_000n);
  });
  it("throws for a timestamp no block carries, or one after the head", async () => {
    await expect(findL2BlockAtTimestamp(l2, tsOf(156_300_000n) + 1n, HEAD_PT)).rejects.toThrow(/No L2 block/);
    await expect(findL2BlockAtTimestamp(l2, tsOf(HEAD) + 2n, HEAD_PT)).rejects.toThrow(/after the L2 head/);
  });
});

describe("computeOutputRoot / findProvableGame", () => {
  it("legacy: verifies the newest candidate whose claim matches L2 state and skips mismatches", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const root19584 = await computeOutputRoot(l2, 156_423_987n);
    const games = [game(19585, 156_425_914n, NOW, `0x${"ff".repeat(32)}`), game(19584, 156_423_987n, NOW - 3600, root19584), JUNK];
    const g = await findProvableGame(l2, games, pt(156_423_000n), HEAD_PT);
    expect(g).toMatchObject({ index: 19584n, verified: true, proofBlockNumber: 156_423_987n, expectedOutputRoot: root19584 });
  });
  it("returns null when nothing covers the withdrawal, even with junk games present", async () => {
    expect(await findProvableGame(l2Stub(receiptWithWithdrawal()), [...GAMES, JUNK], pt(156_427_000n), HEAD_PT)).toBeNull();
    expect(await findProvableGame(l2Stub(receiptWithWithdrawal()), [...SUPER, SUPER_JUNK], { blockNumber: HEAD, timestamp: tsOf(HEAD) }, HEAD_PT)).toBeNull();
  });
  it("legacy: falls back to the newest plausible candidate, unverified, when eth_getProof is unavailable", async () => {
    const g = await findProvableGame(l2Stub(receiptWithWithdrawal(), { proof: "unsupported" }), [...GAMES, JUNK], pt(156_423_000n), HEAD_PT);
    expect(g).toMatchObject({ index: 19585n, verified: false });
  });
  it("super: resolves the game's timestamp to a block and verifies the per-chain root, skipping a game whose root is wrong", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const blockAt = (t: bigint) => (t - tsOf(0n)) / 2n;
    const good = superGame(20099, T0 - 3600n, NOW - 4212, await computeOutputRoot(l2, blockAt(T0 - 3600n)));
    const games = [SUPER[0]!, good, SUPER[2]!, SUPER_JUNK]; // 20100's placeholder root does not match L2 state
    const g = await findProvableGame(l2, games, { blockNumber: 0n, timestamp: T0 - 7200n }, HEAD_PT);
    expect(g).toMatchObject({ index: 20099n, verified: true, usesSuperRoots: true, proofBlockNumber: blockAt(T0 - 3600n) });
    expect(g!.expectedOutputRoot).toBe(superRootOutputRoot(good, 10n));
  });
  it("super: never uses a game whose extraData does not decode, unless L1 can supply rootClaimByChainId", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const blockAt = (t: bigint) => (t - tsOf(0n)) / 2n;
    const root = await computeOutputRoot(l2, blockAt(T0));
    const opaque: GameInfo = { ...superGame(20100, T0, NOW - 600, root), extraData: `0x${"00".repeat(32)}` };
    const point = { blockNumber: 0n, timestamp: T0 - 10n };
    expect(await findProvableGame(l2, [opaque], point, HEAD_PT)).toBeNull();
    const l1 = { getCode: async () => "0x" as const, readContract: async ({ functionName }: { functionName: string }) => (functionName === "rootClaimByChainId" ? root : null) };
    expect(await findProvableGame(l2, [opaque], point, HEAD_PT, { l1 })).toMatchObject({ index: 20100n, verified: true, expectedOutputRoot: root });
  });
  it("super: falls back unverified when eth_getProof is unavailable but the timestamp resolves", async () => {
    const l2 = l2Stub(receiptWithWithdrawal(), { proof: "unsupported" });
    const g = await findProvableGame(l2, SUPER, { blockNumber: 0n, timestamp: T0 - 10n }, HEAD_PT);
    expect(g).toMatchObject({ index: 20100n, verified: false, usesSuperRoots: true });
  });
});

describe("classifyCheckRevert / revertInfo", () => {
  it("maps portal errors like viem does", () => {
    expect(classifyCheckRevert({ errorName: "OptimismPortal_Unproven" })).toBe("ready-to-prove");
    expect(classifyCheckRevert({ errorName: "OptimismPortal_AlreadyFinalized" })).toBe("finalized");
    expect(classifyCheckRevert({ errorName: "OptimismPortal_ProofNotOldEnough" })).toBe("needs-game-check");
    expect(classifyCheckRevert({ errorName: "OptimismPortal_InvalidRootClaim" })).toBe("needs-game-check");
    expect(classifyCheckRevert({ reason: "OptimismPortal: proven withdrawal has not matured yet" })).toBe("waiting-to-finalize");
    expect(classifyCheckRevert({ reason: "OptimismPortal: invalid game type" })).toBe("ready-to-prove");
    expect(classifyCheckRevert({ errorName: "SomethingNew" })).toBeNull();
  });
  it("walks a viem error chain for errorName and reason", () => {
    const e = Object.assign(new Error("outer"), { cause: { name: "ContractFunctionRevertedError", data: { errorName: "OptimismPortal_Unproven" } } });
    expect(revertInfo(e)).toEqual({ errorName: "OptimismPortal_Unproven" });
    const s = Object.assign(new Error("outer"), { cause: { reason: "OptimismPortal: output proposal in air-gap" } });
    expect(revertInfo(s)).toEqual({ reason: "OptimismPortal: output proposal in air-gap" });
  });
});

/** Minimal receipt with one real MessagePassed log so getWithdrawals() finds a withdrawal. */
function receiptWithWithdrawal(status: "success" | "reverted" = "success", logs?: unknown[]): TransactionReceipt {
  const log = {
    address: "0x4200000000000000000000000000000000000016",
    topics: [
      "0x02a52367d10742d8032712c1bb8e0144ff1ec5ffda1ed7d70bb05a2744955054",
      "0x0001000000000000000000000000000000000000000000000000000000000001",
      "0x0000000000000000000000004200000000000000000000000000000000000007",
      "0x00000000000000000000000025ace71c97b33cc4729cf772ae268934f7ab5fa1",
    ],
    data:
      "0x" +
      "0000000000000000000000000000000000000000000000000000000000000000" +
      "0000000000000000000000000000000000000000000000000000000000030d40" +
      "0000000000000000000000000000000000000000000000000000000000000080" +
      FINALIZED_WITHDRAWAL.withdrawalHash.slice(2) +
      "0000000000000000000000000000000000000000000000000000000000000000",
    blockNumber: 156_427_000n, transactionHash: FINALIZED_WITHDRAWAL.l2TxHash, logIndex: 0, transactionIndex: 0,
    blockHash: "0x" + "11".repeat(32), removed: false,
  };
  return {
    status, logs: (logs ?? [log]) as never, blockNumber: 156_427_000n, transactionHash: FINALIZED_WITHDRAWAL.l2TxHash,
  } as unknown as TransactionReceipt;
}

type PortalState = {
  finalized?: boolean;
  submitter?: Address;
  check?: "ok" | { errorName?: string; reason?: string };
  game?: { proper: boolean; respected: boolean | "reverts"; finalized: boolean };
  games?: GameInfo[];
};

function revert(info: { errorName?: string; reason?: string }) {
  return Object.assign(new Error("The contract function \"checkWithdrawal\" reverted."), {
    name: "ContractFunctionExecutionError",
    cause: { name: "ContractFunctionRevertedError", data: info.errorName ? { errorName: info.errorName } : undefined, reason: info.reason },
  });
}

/** Synthetic proxy address per game index, so the stub can answer per-game reads. */
const proxyFor = (index: bigint): Address => getAddress(`0x${index.toString(16).padStart(40, "0")}`);

/** Serves the factory, the portal and the game proxies for a synthetic game list (legacy = type 8, super = type 9). */
function l1Stub(state: PortalState, seconds = 100): L1StatusReader {
  const games = state.games ?? [...GAMES, JUNK];
  const typeOf = (g: GameInfo) => (g.usesSuperRoots ? 9 : 8);
  const respected = games[0] ? typeOf(games[0]) : 8;
  const byIndex = (i: bigint) => games.find((g) => g.index === i);
  const byProxy = (a: Address) => games.find((g) => proxyFor(g.index).toLowerCase() === a.toLowerCase());
  const maxIndex = games.reduce((m, g) => (g.index > m ? g.index : m), 0n);
  const stub: L1StatusReader = {
    getCode: async () => "0x60",
    readContract: async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      switch (functionName) {
        case "gameCount": return maxIndex + 1n;
        case "respectedGameType": return respected;
        case "gameAtIndex": { const g = byIndex(args![0] as bigint); return g ? [typeOf(g), g.timestamp, proxyFor(g.index)] : [0, 0n, zeroAddress]; }
        case "l2SequenceNumber": return byProxy(address)!.l2BlockNumber;
        case "rootClaim": return byProxy(address)!.rootClaim;
        case "extraData": { const e = byProxy(address)!.extraData; if (!e) throw new Error("no extraData()"); return e; }
        case "finalizedWithdrawals": return state.finalized ?? false;
        case "numProofSubmitters": return state.submitter ? 1n : 0n;
        case "proofSubmitters": return state.submitter;
        case "checkWithdrawal": if (state.check === "ok" || !state.check) return undefined; throw revert(state.check);
        case "provenWithdrawals": return ["0x41CaC3C40139eB27Ab0F89c91A395c48f7b1a0b3", 1728655559n];
        case "anchorStateRegistry": return "0x23B2C62946350F4246f9f9D027e071f0264FD113";
        case "isGameProper": return state.game?.proper ?? true;
        case "isGameRespected": if (state.game?.respected === "reverts") throw new Error("reverted"); return state.game?.respected ?? true;
        case "isGameFinalized": return state.game?.finalized ?? true;
        case "rootClaimByChainId": throw new Error("not a super game");
        default: throw new Error(`unexpected read ${functionName}`);
      }
    },
    multicall: async ({ contracts }) =>
      Promise.all(
        contracts.map(async (c) => {
          try {
            return { status: "success" as const, result: await stub.readContract(c) };
          } catch (error) {
            return { status: "failure" as const, error };
          }
        }),
      ),
    getTimeToFinalize: async () => ({ seconds, timestamp: Date.now() + seconds * 1000 }),
  };
  return stub;
}

describe("listRecentGames", () => {
  it("returns the respected type's games newest first, with packed metadata and the super-root flag", async () => {
    const games = await listRecentGames(l1Stub({ games: [...SUPER, SUPER_JUNK] }));
    expect(games.map((g) => g.index)).toEqual([20100n, 20099n, 20098n, 20097n, 20090n]);
    expect(games.every((g) => g.usesSuperRoots)).toBe(true);
    expect(games[0]!.extraData).toBe(SUPER[0]!.extraData);
    expect(games[0]!.rootClaim).toBe(SUPER[0]!.rootClaim);
    expect(games[0]!.metadata).toBe(packGameMetadata(9, SUPER[0]!.timestamp, proxyFor(20100n)));
    expect(gameProxyAddress(games[0]!.metadata!)).toBe(proxyFor(20100n));
  });
  it("drops games of another type and tolerates proxies without extraData()", async () => {
    const stray = { ...game(20096, 156_427_000n, NOW - 5000), index: 20096n };
    const games = await listRecentGames(l1Stub({ games: [...SUPER, stray] }));
    expect(games.map((g) => g.index)).toEqual([20100n, 20099n, 20098n, 20097n]);
    const legacy = await listRecentGames(l1Stub({}));
    expect(legacy.map((g) => g.index)).toEqual([19585n, 19584n, 19583n, 19582n, 19565n]);
    expect(legacy[0]!.usesSuperRoots).toBe(false);
    expect(legacy[0]!.extraData).toBeUndefined();
  });
  it("only looks back the requested number of factory entries", async () => {
    const games = await listRecentGames(l1Stub({ games: [...SUPER] }), 2);
    expect(games.map((g) => g.index)).toEqual([20100n, 20099n]);
    expect(await listRecentGames(l1Stub({ games: [] }))).toEqual([]);
  });
});

describe("getStatus (mocked portal)", () => {
  const hash = FINALIZED_WITHDRAWAL.l2TxHash;
  const opts = { now: () => NOW };
  // receipt block 156_427_000: its timestamp on the synthetic clock is tsOf(156_427_000n) = tsOf(HEAD) - 700

  it("finalized wins before anything else", async () => {
    const s = await getStatus(l1Stub({ finalized: true, submitter: TO }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("finalized");
    expect(s.secondsRemaining).toBeUndefined();
    expect(s.action).toBeUndefined();
    expect(s.withdrawal.withdrawalHash).toBe(FINALIZED_WITHDRAWAL.withdrawalHash);
  });

  it("legacy, unproven, no covering game: waiting-to-prove with a cadence-based countdown, junk ignored", async () => {
    const s = await getStatus(l1Stub({}), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-prove");
    expect(s.secondsRemaining).toBe(3612 - 600);
    expect(s.readyAt).toBe(NOW + 3612 - 600);
    expect(s.game).toBeUndefined();
  });

  it("legacy, unproven, verified covering game: ready-to-prove carrying the game", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const root = await computeOutputRoot(l2, 156_427_100n);
    const games = [game(19586, 156_427_100n, NOW, root), ...GAMES, JUNK];
    const s = await getStatus(l1Stub({ games }), l2, hash, opts);
    expect(s.stage).toBe("ready-to-prove");
    expect(s.action).toBe("prove");
    expect(s.game).toMatchObject({ index: 19586n, verified: true, proofBlockNumber: 156_427_100n });
  });

  it("legacy, covering game with a wrong root claim: still waiting", async () => {
    const games = [game(19586, 156_427_100n, NOW, `0x${"ee".repeat(32)}`), ...GAMES];
    const s = await getStatus(l1Stub({ games }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-prove");
  });

  it("super, unproven, no game reaches the withdrawal time: waiting-to-prove with a seconds-based countdown", async () => {
    // SUPER's newest game is at tsOf(HEAD) - 1200; the withdrawal is at tsOf(HEAD) - 700
    const s = await getStatus(l1Stub({ games: [...SUPER, SUPER_JUNK] }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-prove");
    expect(s.secondsRemaining).toBe(3612 - 600);
    expect(s.game).toBeUndefined();
  });

  it("super, unproven, a verified game covers the withdrawal time: ready-to-prove with the resolved proof block", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const covering = superGame(20101, tsOf(156_427_100n), NOW - 60, await computeOutputRoot(l2, 156_427_100n));
    const s = await getStatus(l1Stub({ games: [covering, ...SUPER, SUPER_JUNK] }), l2, hash, opts);
    expect(s.stage).toBe("ready-to-prove");
    expect(s.action).toBe("prove");
    expect(s.game).toMatchObject({ index: 20101n, verified: true, usesSuperRoots: true, proofBlockNumber: 156_427_100n, l2BlockNumber: tsOf(156_427_100n) });
  });

  it("proven and checkWithdrawal passes: ready-to-finalize with the submitter", async () => {
    const s = await getStatus(l1Stub({ submitter: TO, check: "ok" }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s).toMatchObject({ stage: "ready-to-finalize", action: "finalize", proofSubmitter: TO });
  });

  it("proven but not matured: waiting-to-finalize with countdown", async () => {
    const s = await getStatus(l1Stub({ submitter: TO, check: { errorName: "OptimismPortal_ProofNotOldEnough" }, game: { proper: true, respected: "reverts", finalized: true } }, 5000), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-finalize");
    expect(s.secondsRemaining).toBe(5000);
    expect(s.readyAt).toBe(NOW + 5000);
  });

  it("proven but the game is not finalized yet: waiting-to-finalize with detail", async () => {
    const s = await getStatus(l1Stub({ submitter: TO, check: { errorName: "OptimismPortal_InvalidRootClaim" }, game: { proper: true, respected: true, finalized: false } }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-finalize");
    expect(s.detail).toMatch(/dispute game to resolve/i);
  });

  it("proven against a game that was invalidated: ready-to-prove again", async () => {
    const s = await getStatus(l1Stub({ submitter: TO, check: { errorName: "OptimismPortal_InvalidRootClaim" }, game: { proper: false, respected: true, finalized: true } }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s).toMatchObject({ stage: "ready-to-prove", action: "prove" });
    expect(s.detail).toMatch(/invalidated/i);
  });

  it("proven with a string-reason revert from an older portal: waiting-to-finalize", async () => {
    const s = await getStatus(l1Stub({ submitter: TO, check: { reason: "OptimismPortal: proven withdrawal has not matured yet" } }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-finalize");
  });

  it("throws a typed error on an unrecognised portal revert instead of guessing", async () => {
    await expect(getStatus(l1Stub({ submitter: TO, check: { errorName: "OptimismPortal_SomethingNew" } }), l2Stub(receiptWithWithdrawal()), hash, opts)).rejects.toThrow(WithdrawalStatusError);
  });

  it("throws NotAWithdrawalError on a reverted tx or a tx without MessagePassed", async () => {
    await expect(getStatus(l1Stub({}), l2Stub(receiptWithWithdrawal("reverted")), hash, opts)).rejects.toThrow(NotAWithdrawalError);
    await expect(getStatus(l1Stub({}), l2Stub(receiptWithWithdrawal("success", [])), hash, opts)).rejects.toThrow(NotAWithdrawalError);
  });
});

describe("prove (mocked)", () => {
  it("refuses when no validated game covers the withdrawal", async () => {
    const wallet = { proveWithdrawal: async () => "0x01" as Hash };
    const l2 = { ...l2Stub(receiptWithWithdrawal()), buildProveWithdrawal: async () => { throw new Error("should not be called"); } };
    await expect(prove(wallet, l1Stub({}), l2, FINALIZED_WITHDRAWAL.l2TxHash)).rejects.toThrow(NotReadyError);
  });
  it("legacy: builds the proof against the verified game's block and submits it at the game's index", async () => {
    const l2base = l2Stub(receiptWithWithdrawal());
    const root = await computeOutputRoot(l2base, 156_427_100n);
    const games = [game(19586, 156_427_100n, NOW, root), ...GAMES, JUNK];
    let built: unknown;
    let sent: unknown;
    const l2 = { ...l2base, buildProveWithdrawal: async (args: unknown) => { built = args; return { withdrawal, l2OutputIndex: 19586n, outputRootProof: { version: "0x", stateRoot: "0x", messagePasserStorageRoot: "0x", latestBlockhash: "0x" }, withdrawalProof: [] } as never; } };
    const wallet = { proveWithdrawal: async (args: unknown) => { sent = args; return "0xbeef" as Hash; } };
    const h = await prove(wallet, l1Stub({ games }), l2, FINALIZED_WITHDRAWAL.l2TxHash);
    expect(h).toBe("0xbeef");
    expect(built).toMatchObject({ output: { outputIndex: 19586n, l2BlockNumber: 156_427_100n, outputRoot: root } });
    expect(sent).toMatchObject({ l2OutputIndex: 19586n });
  });
  it("super: builds the proof from the block at the game's timestamp, against the per-chain root, at the game's index", async () => {
    const l2base = l2Stub(receiptWithWithdrawal());
    const root = await computeOutputRoot(l2base, 156_427_100n);
    const covering = superGame(20101, tsOf(156_427_100n), NOW - 60, root);
    let built: unknown;
    const l2 = { ...l2base, buildProveWithdrawal: async (args: unknown) => { built = args; return { withdrawal, l2OutputIndex: 20101n, outputRootProof: { version: "0x", stateRoot: "0x", messagePasserStorageRoot: "0x", latestBlockhash: "0x" }, withdrawalProof: [] } as never; } };
    const wallet = { proveWithdrawal: async () => "0xcafe" as Hash };
    expect(await prove(wallet, l1Stub({ games: [covering, ...SUPER] }), l2, FINALIZED_WITHDRAWAL.l2TxHash)).toBe("0xcafe");
    expect(built).toMatchObject({ output: { outputIndex: 20101n, l2BlockNumber: 156_427_100n, outputRoot: root } });
  });
});

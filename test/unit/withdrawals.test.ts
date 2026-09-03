import { describe, it, expect } from "vitest";
import type { Address, Hash, Hex, TransactionReceipt } from "viem";
import {
  buildWithdrawTx,
  getStatus,
  mapStatus,
  prove,
  selectCandidateGames,
  estimateTimeToProve,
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
  type WithdrawalStage,
  type L1StatusReader,
  type L2StatusReader,
} from "../../src/lib/withdrawals.js";
import { L2_STANDARD_BRIDGE, ARROW_L2, FINALIZED_WITHDRAWAL } from "../fixtures.js";

const TO = "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as const;
const NOW = 1_800_000_000;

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

// Synthetic games: one per hour, 1800 blocks apart, newest first. Plus one junk game claiming a timestamp-sized block.
const HEAD = 156_427_350n;
const game = (index: number, l2BlockNumber: bigint, timestamp: number, rootClaim: Hex = `0x${index.toString(16).padStart(64, "0")}`): GameInfo => ({
  index: BigInt(index), l2BlockNumber, timestamp: BigInt(timestamp), rootClaim,
});
const GAMES: GameInfo[] = [
  game(19585, 156_425_914n, NOW - 600),
  game(19584, 156_423_987n, NOW - 600 - 3612),
  game(19583, 156_422_274n, NOW - 600 - 3612 - 3624),
  game(19582, 156_420_500n, NOW - 600 - 3612 - 3624 - 3600),
];
const JUNK = game(19565, 1_788_379_214n, NOW - 80_000);

describe("selectCandidateGames", () => {
  it("drops games claiming blocks beyond the L2 head and games below the withdrawal block", () => {
    const all = [...GAMES, JUNK];
    expect(selectCandidateGames(all, 156_427_000n, HEAD)).toEqual([]);
    expect(selectCandidateGames(all, 156_423_000n, HEAD).map((g) => g.index)).toEqual([19585n, 19584n]);
    expect(selectCandidateGames(all, 156_423_987n, HEAD).map((g) => g.index)).toEqual([19585n, 19584n]);
  });
  it("orders newest first regardless of input order", () => {
    expect(selectCandidateGames([...GAMES].reverse(), 0n, HEAD)[0]!.index).toBe(19585n);
  });
});

describe("estimateTimeToProve", () => {
  it("projects the next game from the median cadence, ignoring junk games", () => {
    const t = estimateTimeToProve([...GAMES, JUNK], 156_427_000n, HEAD, NOW);
    // latest legit game at -600s; one more game (1086 blocks away < 1800/game) at ~3612s cadence
    expect(t.seconds).toBe(3612 - 600);
    expect(t.timestamp).toBe(NOW - 600 + 3612);
  });
  it("needs several games when the withdrawal is far ahead", () => {
    const t = estimateTimeToProve(GAMES, 156_425_914n + 4000n, HEAD, NOW);
    expect(t.seconds).toBe(3 * 3612 - 600);
  });
  it("falls back to an hour with no history and to zero when already covered", () => {
    expect(estimateTimeToProve([], 1n, HEAD, NOW)).toEqual({ seconds: 3600, timestamp: NOW + 3600 });
    expect(estimateTimeToProve(GAMES, 156_425_000n, HEAD, NOW).seconds).toBe(0);
  });
});

/** L2 stub whose state yields a deterministic output root. */
function l2Stub(receipt: TransactionReceipt, opts: { proof?: "ok" | "unsupported"; head?: bigint } = {}): L2StatusReader {
  return {
    getTransactionReceipt: async () => receipt,
    getBlockNumber: async () => opts.head ?? HEAD,
    getBlock: async ({ blockNumber }) => ({ hash: `0x${blockNumber.toString(16).padStart(64, "a")}`, stateRoot: `0x${"11".repeat(32)}` }),
    getProof: async () => {
      if (opts.proof === "unsupported") throw new Error("Invalid parameters were provided to the RPC method.");
      return { storageHash: `0x${"22".repeat(32)}` };
    },
  };
}

describe("computeOutputRoot / findProvableGame", () => {
  it("verifies the newest candidate whose claim matches L2 state and skips mismatches", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const root19584 = await computeOutputRoot(l2, 156_423_987n);
    const games = [game(19585, 156_425_914n, NOW, `0x${"ff".repeat(32)}`), game(19584, 156_423_987n, NOW - 3600, root19584), JUNK];
    const g = await findProvableGame(l2, games, 156_423_000n, HEAD);
    expect(g).toMatchObject({ index: 19584n, verified: true });
  });
  it("returns null when nothing covers the block, even with junk games present", async () => {
    expect(await findProvableGame(l2Stub(receiptWithWithdrawal()), [...GAMES, JUNK], 156_427_000n, HEAD)).toBeNull();
  });
  it("falls back to the newest plausible candidate, unverified, when eth_getProof is unavailable", async () => {
    const g = await findProvableGame(l2Stub(receiptWithWithdrawal(), { proof: "unsupported" }), [...GAMES, JUNK], 156_423_000n, HEAD);
    expect(g).toMatchObject({ index: 19585n, verified: false });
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

function l1Stub(state: PortalState, seconds = 100): L1StatusReader {
  return {
    getCode: async () => "0x60",
    readContract: async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case "finalizedWithdrawals": return state.finalized ?? false;
        case "numProofSubmitters": return state.submitter ? 1n : 0n;
        case "proofSubmitters": return state.submitter;
        case "checkWithdrawal": if (state.check === "ok" || !state.check) return undefined; throw revert(state.check);
        case "provenWithdrawals": return ["0x41CaC3C40139eB27Ab0F89c91A395c48f7b1a0b3", 1728655559n];
        case "anchorStateRegistry": return "0x23B2C62946350F4246f9f9D027e071f0264FD113";
        case "isGameProper": return state.game?.proper ?? true;
        case "isGameRespected": if (state.game?.respected === "reverts") throw new Error("reverted"); return state.game?.respected ?? true;
        case "isGameFinalized": return state.game?.finalized ?? true;
        default: throw new Error(`unexpected read ${functionName}`);
      }
    },
    getGames: async () => state.games ?? [...GAMES, JUNK],
    getTimeToFinalize: async () => ({ seconds, timestamp: Date.now() + seconds * 1000 }),
  };
}

describe("getStatus (mocked portal)", () => {
  const hash = FINALIZED_WITHDRAWAL.l2TxHash;
  const opts = { now: () => NOW };

  it("finalized wins before anything else", async () => {
    const s = await getStatus(l1Stub({ finalized: true, submitter: TO }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("finalized");
    expect(s.secondsRemaining).toBeUndefined();
    expect(s.action).toBeUndefined();
    expect(s.withdrawal.withdrawalHash).toBe(FINALIZED_WITHDRAWAL.withdrawalHash);
  });

  it("unproven with no covering game: waiting-to-prove with a cadence-based countdown, junk game ignored", async () => {
    const s = await getStatus(l1Stub({}), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-prove");
    expect(s.secondsRemaining).toBe(3612 - 600);
    expect(s.readyAt).toBe(NOW + 3612 - 600);
    expect(s.game).toBeUndefined();
  });

  it("unproven with a verified covering game: ready-to-prove carrying the game", async () => {
    const l2 = l2Stub(receiptWithWithdrawal());
    const root = await computeOutputRoot(l2, 156_427_100n);
    const games = [game(19586, 156_427_100n, NOW, root), ...GAMES, JUNK];
    const s = await getStatus(l1Stub({ games }), l2, hash, opts);
    expect(s.stage).toBe("ready-to-prove");
    expect(s.action).toBe("prove");
    expect(s.game).toMatchObject({ index: 19586n, verified: true });
  });

  it("unproven with a covering game whose root claim is wrong: still waiting", async () => {
    const games = [game(19586, 156_427_100n, NOW, `0x${"ee".repeat(32)}`), ...GAMES];
    const s = await getStatus(l1Stub({ games }), l2Stub(receiptWithWithdrawal()), hash, opts);
    expect(s.stage).toBe("waiting-to-prove");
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
  it("builds the proof against the verified game and submits it", async () => {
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
});

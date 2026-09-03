/**
 * Withdrawal lifecycle for OP Mainnet -> Ethereum through the canonical bridge.
 *
 *   initiate (L2)  -> buildWithdrawTx          L2StandardBridge.withdrawTo
 *   status         -> getStatus                portal reads + validated dispute-game selection
 *   prove (L1)     -> prove                    findProvableGame -> buildProveWithdrawal -> proveWithdrawal
 *   finalize (L1)  -> finalize                 finalizeWithdrawal (external-proof aware)
 *   discovery      -> findWithdrawals          chunked getLogs of ERC20BridgeInitiated
 *
 * Framework-free. Clients are typed structurally so the unit tier can mock
 * them and any viem client (extended with publicActionsL1/L2, walletActionsL1)
 * satisfies them.
 *
 * Why not viem's getWithdrawalStatus / waitToProve: dispute games are
 * permissionless. The fork tests found a game on OP Mainnet (index 19565)
 * whose claimed L2 block is a timestamp-sized number; viem's getGame picks any
 * game numerically above the withdrawal block, so every fresh withdrawal
 * looked "ready-to-prove" and a prove tx would have targeted a junk root.
 * viem also reports a proven withdrawal as "waiting-to-prove" once its game
 * falls out of the last N games. Here games must (a) cover the withdrawal
 * block, (b) not claim a block beyond the L2 head, and (c) when the RPC can
 * serve eth_getProof, carry a root claim that matches the L2 state we compute.
 * Proven withdrawals are classified from the portal's own checkWithdrawal.
 *
 * Chain constants come from viem/chains (optimism.contracts). Never hardcode.
 */

import {
  type Address,
  type Hash,
  type Hex,
  type TransactionReceipt,
  decodeEventLog,
  encodeAbiParameters,
  getAddress,
  isAddress,
  keccak256,
  parseAbi,
  zeroAddress,
  zeroHash,
} from "viem";
import { optimism } from "viem/chains";
import { getWithdrawals } from "viem/op-stack";
import { L2_STANDARD_BRIDGE, type ChainReader } from "./resolver.js";

// ---------------------------------------------------------------------------
// Constants and ABIs
// ---------------------------------------------------------------------------

/** OptimismPortal proxy on Ethereum for OP Mainnet (from viem/chains). */
export const OPTIMISM_PORTAL: Address = optimism.contracts.portal[1].address;
/** L2ToL1MessagePasser predeploy; its storage root is part of every output root. */
export const L2_TO_L1_MESSAGE_PASSER: Address = optimism.contracts.l2ToL1MessagePasser.address;

/** L2StandardBridge surface we touch. Both events fire on every ERC-20 withdrawal. */
export const L2_STANDARD_BRIDGE_ABI = parseAbi([
  "function withdrawTo(address _l2Token, address _to, uint256 _amount, uint32 _minGasLimit, bytes _extraData)",
  "event WithdrawalInitiated(address indexed _l1Token, address indexed _l2Token, address indexed _from, address _to, uint256 _amount, bytes _data)",
  "event ERC20BridgeInitiated(address indexed localToken, address indexed remoteToken, address indexed from, address to, uint256 amount, bytes extraData)",
]);

const ERC20_BRIDGE_INITIATED = [L2_STANDARD_BRIDGE_ABI[2]] as const;

/** OptimismPortal v3+ (fault proofs): the reads we make and the reverts we classify. */
const portalAbi = parseAbi([
  "function finalizedWithdrawals(bytes32) view returns (bool)",
  "function numProofSubmitters(bytes32 _withdrawalHash) view returns (uint256)",
  "function proofSubmitters(bytes32 _withdrawalHash, uint256 _index) view returns (address)",
  "function provenWithdrawals(bytes32, address) view returns (address disputeGameProxy, uint64 timestamp)",
  "function checkWithdrawal(bytes32 _withdrawalHash, address _proofSubmitter) view",
  "function anchorStateRegistry() view returns (address)",
  "error OptimismPortal_Unproven()",
  "error OptimismPortal_ProofNotOldEnough()",
  "error OptimismPortal_InvalidRootClaim()",
  "error OptimismPortal_InvalidProofTimestamp()",
  "error OptimismPortal_AlreadyFinalized()",
  "error Unproven()",
  "error InvalidGameType()",
  "error LegacyGame()",
  "error Blacklisted()",
  "error InvalidDisputeGame()",
  "error ProposalNotValidated()",
]);

const anchorRegistryAbi = parseAbi([
  "function isGameProper(address) view returns (bool)",
  "function isGameRespected(address) view returns (bool)",
  "function isGameFinalized(address) view returns (bool)",
]);

/** Gas forwarded to the L1 relay of the finalizeBridgeERC20 call. Standard bridge default. */
export const WITHDRAW_MIN_GAS_LIMIT = 200_000;

/** Largest block range public OP RPCs accept for eth_getLogs (mainnet.optimism.io, drpc free). */
export const LOG_CHUNK_SIZE = 10_000n;

/** How many recent dispute games to consider. ~1 game/hour on OP Mainnet. */
export const DEFAULT_GAME_LIMIT = 100;
/** How many candidate games to verify against L2 state before giving up. */
export const DEFAULT_VERIFY_GAMES = 3;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Mirrors viem's op-stack Withdrawal (the MessagePassed payload). */
export interface Withdrawal {
  nonce: bigint;
  sender: Hex;
  target: Hex;
  value: bigint;
  gasLimit: bigint;
  data: Hex;
  withdrawalHash: Hex;
}

/** The 6-field WithdrawalTransaction struct the portal takes (viem strips withdrawalHash when building proofs). */
export type WithdrawalTx = Omit<Withdrawal, "withdrawalHash">;

export type WithdrawalStage =
  | "waiting-to-prove"
  | "ready-to-prove"
  | "waiting-to-finalize"
  | "ready-to-finalize"
  | "finalized";

export type WithdrawalAction = "prove" | "finalize";

/** A dispute game as viem's getGames returns it (l2BlockNumber is the game's l2SequenceNumber). */
export interface GameInfo {
  index: bigint;
  l2BlockNumber: bigint;
  rootClaim: Hex;
  timestamp: bigint;
}

export interface ProvableGame extends GameInfo {
  /** True when the root claim matched the output root computed from L2 state. */
  verified: boolean;
}

export interface WithdrawalStatus {
  stage: WithdrawalStage;
  /** Seconds until the next stage is actionable. Only for waiting-* stages. */
  secondsRemaining?: number;
  /** Unix seconds when the next stage is actionable. Only for waiting-* stages. */
  readyAt?: number;
  /** L1 action the user can take right now, if any. */
  action?: WithdrawalAction;
  withdrawal: Withdrawal;
  l2TxHash: Hash;
  l2BlockNumber: bigint;
  /** Decoded ERC20BridgeInitiated, when the tx was a standard-bridge token withdrawal. */
  transfer?: BridgeTransfer;
  /** The game a proof would target (ready-to-prove only). */
  game?: ProvableGame;
  /** Who submitted the current proof (proven stages only). */
  proofSubmitter?: Address;
  /** One line of extra context, e.g. why a re-prove is needed. */
  detail?: string;
}

export interface BridgeTransfer {
  l2Token: Address;
  l1Token: Address;
  from: Address;
  to: Address;
  amount: bigint;
}

export interface FoundWithdrawal extends BridgeTransfer {
  l2TxHash: Hash;
  blockNumber: bigint;
}

export interface WithdrawTx {
  address: Address;
  abi: typeof L2_STANDARD_BRIDGE_ABI;
  functionName: "withdrawTo";
  args: readonly [Address, Address, bigint, number, Hex];
  chainId: typeof optimism.id;
}

export class NotAWithdrawalError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "NotAWithdrawalError";
  }
}

export class NotProvenError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "NotProvenError";
  }
}

export class NotReadyError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "NotReadyError";
  }
}

export class WithdrawalStatusError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "WithdrawalStatusError";
  }
}

// Structural client shapes. Any viem client with the matching actions fits.
export type Timing = { seconds: number; timestamp?: number | undefined };

export interface L2ReceiptReader {
  getTransactionReceipt(args: { hash: Hash }): Promise<TransactionReceipt>;
}

export interface L2StatusReader extends L2ReceiptReader {
  getBlockNumber(): Promise<bigint>;
  getBlock(args: { blockNumber: bigint }): Promise<{ hash: Hex | null; stateRoot: Hex }>;
  getProof(args: { address: Address; storageKeys: Hex[]; blockNumber: bigint }): Promise<{ storageHash: Hex }>;
}

export interface L1StatusReader extends ChainReader {
  getGames(args: { targetChain: typeof optimism; limit?: number }): Promise<readonly GameInfo[]>;
  getTimeToFinalize(args: { withdrawalHash: Hash; targetChain: typeof optimism }): Promise<Timing>;
}

/** Output descriptor viem's buildProveWithdrawal expects (derived from the chosen game). */
export interface ProveOutput {
  outputIndex: bigint;
  outputRoot: Hex;
  timestamp: bigint;
  l2BlockNumber: bigint;
}

export interface ProveArgs {
  withdrawal: WithdrawalTx;
  l2OutputIndex: bigint;
  outputRootProof: { version: Hex; stateRoot: Hex; messagePasserStorageRoot: Hex; latestBlockhash: Hex };
  withdrawalProof: readonly Hex[];
}

export interface L2ProofBuilder extends L2StatusReader {
  buildProveWithdrawal(args: { withdrawal: Withdrawal; output: ProveOutput }): Promise<ProveArgs>;
}

// viem's wallet actions accept either a targetChain or a portalAddress; the
// structural shapes below are supertypes of viem's parameter types so any
// walletActionsL1() client is assignable without casts.
export interface L1ProveWallet {
  proveWithdrawal(args: ProveArgs & { targetChain?: unknown }): Promise<Hash>;
}

export interface L1FinalizeWallet {
  account?: { address: Address } | undefined;
  finalizeWithdrawal(args: {
    withdrawal: WithdrawalTx;
    targetChain?: unknown;
    proofSubmitter?: Address | null | undefined;
  }): Promise<Hash>;
}

export interface RawLog {
  address: Address;
  transactionHash: Hash;
  blockNumber: bigint;
  topics: readonly Hex[];
  data: Hex;
}

export interface LogReader {
  getBlockNumber(): Promise<bigint>;
  getLogs(args: {
    address: Address;
    event: (typeof L2_STANDARD_BRIDGE_ABI)[2];
    args: { from: Address };
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<readonly RawLog[]>;
}

export interface StatusOptions {
  gameLimit?: number;
  verifyGames?: number;
  /** Unix seconds; injectable for tests. */
  now?: () => number;
}

// ---------------------------------------------------------------------------
// 1. Initiate
// ---------------------------------------------------------------------------

/**
 * Call params for L2StandardBridge.withdrawTo(l2Token, to, amount, 200000, 0x).
 * Pure. Pass the result to viem writeContract / wagmi useWriteContract.
 * The recipient is immutable once submitted: the bridge releases L1 tokens
 * only to `to`, and there is no cancel.
 */
export function buildWithdrawTx(
  route: { l2Token: Address; l2Bridge: Address },
  to: Address,
  amount: bigint,
): WithdrawTx {
  if (amount <= 0n) throw new Error("Amount must be positive.");
  if (!isAddress(to)) throw new Error(`Recipient is not a valid address: ${to}`);
  const recipient = getAddress(to);
  if (recipient === zeroAddress) throw new Error("Recipient cannot be the zero address.");
  if (getAddress(route.l2Bridge) !== L2_STANDARD_BRIDGE)
    throw new Error("Route is not served by the standard bridge; refusing to build withdrawTo.");
  return {
    address: L2_STANDARD_BRIDGE,
    abi: L2_STANDARD_BRIDGE_ABI,
    functionName: "withdrawTo",
    args: [getAddress(route.l2Token), recipient, amount, WITHDRAW_MIN_GAS_LIMIT, "0x"],
    chainId: optimism.id,
  };
}

// ---------------------------------------------------------------------------
// 2. Receipt helpers
// ---------------------------------------------------------------------------

/**
 * Decode the ERC20BridgeInitiated log from a withdrawal receipt, if present.
 * Decodes against the single event only: viem's decodeEventLog matches on the
 * topic signature, so a multi-event ABI would happily return the earlier
 * WithdrawalInitiated log under the wrong argument names.
 */
export function parseBridgeTransfer(logs: readonly RawLog[]): BridgeTransfer | undefined {
  for (const log of logs) {
    if (getAddress(log.address) !== L2_STANDARD_BRIDGE) continue;
    try {
      const d = decodeEventLog({
        abi: ERC20_BRIDGE_INITIATED,
        topics: log.topics as [Hex, ...Hex[]],
        data: log.data,
      });
      if (d.eventName !== "ERC20BridgeInitiated") continue;
      return {
        l2Token: d.args.localToken,
        l1Token: d.args.remoteToken,
        from: d.args.from,
        to: d.args.to,
        amount: d.args.amount,
      };
    } catch {
      /* not this log */
    }
  }
  return undefined;
}

async function loadWithdrawal(l2: L2ReceiptReader, l2TxHash: Hash) {
  const receipt = await l2.getTransactionReceipt({ hash: l2TxHash });
  if (receipt.status !== "success")
    throw new NotAWithdrawalError("The L2 transaction reverted; there is nothing to prove or finalize.");
  const [withdrawal] = getWithdrawals(receipt);
  if (!withdrawal)
    throw new NotAWithdrawalError("No withdrawal message in this transaction. Is this the withdrawTo tx hash on OP Mainnet?");
  return { receipt, withdrawal: withdrawal as Withdrawal };
}

// ---------------------------------------------------------------------------
// 3. Dispute-game selection (pure parts are unit-tested)
// ---------------------------------------------------------------------------

function byIndexDesc(a: GameInfo, b: GameInfo): number {
  return a.index === b.index ? 0 : a.index > b.index ? -1 : 1;
}

/**
 * Games that could carry this withdrawal: they claim a block at or after the
 * withdrawal's block, and not beyond the L2 head (a claim about a block that
 * does not exist yet is junk by construction). Newest first.
 */
export function selectCandidateGames<G extends GameInfo>(games: readonly G[], l2BlockNumber: bigint, l2Head: bigint): G[] {
  return games.filter((g) => g.l2BlockNumber >= l2BlockNumber && g.l2BlockNumber <= l2Head).sort(byIndexDesc);
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * ETA until a game covering the withdrawal block should exist, from the cadence
 * of recent legitimate games. Pure. Falls back to one hour / 1800 blocks per
 * game when there is too little history.
 */
export function estimateTimeToProve(games: readonly GameInfo[], l2BlockNumber: bigint, l2Head: bigint, nowSec: number): Timing {
  const legit = games.filter((g) => g.l2BlockNumber <= l2Head).sort(byIndexDesc);
  const latest = legit[0];
  if (!latest) return { seconds: 3600, timestamp: nowSec + 3600 };
  if (latest.l2BlockNumber >= l2BlockNumber) return { seconds: 0, timestamp: nowSec };

  const tsDeltas: number[] = [];
  const blockDeltas: number[] = [];
  for (let i = 0; i + 1 < legit.length && i < 20; i++) {
    const a = legit[i]!;
    const b = legit[i + 1]!;
    if (a.timestamp > b.timestamp && a.l2BlockNumber > b.l2BlockNumber) {
      tsDeltas.push(Number(a.timestamp - b.timestamp));
      blockDeltas.push(Number(a.l2BlockNumber - b.l2BlockNumber));
    }
  }
  const interval = median(tsDeltas) || 3600;
  const blocksPerGame = median(blockDeltas) || 1800;
  const gamesNeeded = Math.max(1, Math.ceil(Number(l2BlockNumber - latest.l2BlockNumber) / blocksPerGame));
  const eta = Number(latest.timestamp) + gamesNeeded * interval;
  return { seconds: Math.max(0, Math.ceil(eta - nowSec)), timestamp: eta };
}

/** Output root v0 for an L2 block: keccak(version, stateRoot, messagePasserStorageRoot, blockHash). */
export async function computeOutputRoot(l2: L2StatusReader, blockNumber: bigint): Promise<Hex> {
  const [block, proof] = await Promise.all([
    l2.getBlock({ blockNumber }),
    l2.getProof({ address: L2_TO_L1_MESSAGE_PASSER, storageKeys: [], blockNumber }),
  ]);
  if (!block.hash) throw new Error(`L2 block ${blockNumber} has no hash.`);
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
      [zeroHash, block.stateRoot, proof.storageHash, block.hash],
    ),
  );
}

/**
 * Newest candidate game whose root claim matches the L2 state, verifying up to
 * `verify` candidates. If the RPC cannot serve eth_getProof, the newest
 * plausible candidate is returned unverified. Null when nothing covers the block.
 */
export async function findProvableGame(
  l2: L2StatusReader,
  games: readonly GameInfo[],
  l2BlockNumber: bigint,
  l2Head: bigint,
  verify = DEFAULT_VERIFY_GAMES,
): Promise<ProvableGame | null> {
  const candidates = selectCandidateGames(games, l2BlockNumber, l2Head);
  let unverified: ProvableGame | null = null;
  for (const g of candidates.slice(0, Math.max(1, verify))) {
    const info: GameInfo = { index: g.index, l2BlockNumber: g.l2BlockNumber, rootClaim: g.rootClaim, timestamp: g.timestamp };
    try {
      const root = await computeOutputRoot(l2, g.l2BlockNumber);
      if (root.toLowerCase() === g.rootClaim.toLowerCase()) return { ...info, verified: true };
    } catch {
      unverified ??= { ...info, verified: false };
    }
  }
  return unverified;
}

// ---------------------------------------------------------------------------
// 4. Status
// ---------------------------------------------------------------------------

/** Pure stage -> status shape mapping. Unit-tested. */
export function mapStatus(
  stage: WithdrawalStage,
  timing: Timing | undefined,
  base: { withdrawal: Withdrawal; l2TxHash: Hash; l2BlockNumber: bigint; transfer?: BridgeTransfer },
  nowSec: number = Date.now() / 1000,
): WithdrawalStatus {
  const waiting = stage === "waiting-to-prove" || stage === "waiting-to-finalize";
  const status: WithdrawalStatus = { stage, ...base };
  if (waiting && timing) {
    status.secondsRemaining = Math.max(0, Math.ceil(timing.seconds));
    status.readyAt = Math.floor(nowSec) + status.secondsRemaining;
  }
  if (stage === "ready-to-prove") status.action = "prove";
  if (stage === "ready-to-finalize") status.action = "finalize";
  return status;
}

/**
 * Address that submitted the (latest) proof for this withdrawal, or null if unproven.
 * Under fault proofs the portal keys proofs by submitter, so finalizing from a
 * different wallet must name the submitter explicitly.
 */
export async function getProofSubmitter(l1: ChainReader, withdrawalHash: Hex): Promise<Address | null> {
  const n: bigint = await l1.readContract({
    address: OPTIMISM_PORTAL,
    abi: portalAbi,
    functionName: "numProofSubmitters",
    args: [withdrawalHash],
  });
  if (n === 0n) return null;
  const submitter: Address = await l1.readContract({
    address: OPTIMISM_PORTAL,
    abi: portalAbi,
    functionName: "proofSubmitters",
    args: [withdrawalHash, n - 1n],
  });
  return getAddress(submitter);
}

/** Pull the decoded custom-error name and/or revert reason out of a viem error chain. */
export function revertInfo(e: unknown): { errorName?: string; reason?: string } {
  let cur: unknown = e;
  const out: { errorName?: string; reason?: string } = {};
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    const o = cur as { data?: { errorName?: unknown; args?: unknown }; reason?: unknown; cause?: unknown };
    if (!out.errorName && typeof o.data?.errorName === "string") out.errorName = o.data.errorName;
    if (!out.reason && typeof o.reason === "string") out.reason = o.reason;
    if (!out.reason && Array.isArray(o.data?.args) && typeof o.data.args[0] === "string") out.reason = o.data.args[0];
    cur = o.cause;
  }
  return out;
}

const REPROVE_ERRORS = new Set([
  "OptimismPortal_Unproven",
  "OptimismPortal_InvalidProofTimestamp",
  "Unproven",
  "InvalidGameType",
  "LegacyGame",
  "Blacklisted",
  "InvalidDisputeGame",
  "ProposalNotValidated",
]);
const REPROVE_REASONS = [/has not been proven/i, /invalid game type/i, /created before respected game type/i, /blacklisted/i];
const WAIT_REASONS = [/has not matured/i, /has not been finalized/i, /air-gap/i];

/** Pure mapping of a checkWithdrawal revert to a stage, when no further reads are needed. */
export function classifyCheckRevert(info: { errorName?: string; reason?: string }): WithdrawalStage | "needs-game-check" | null {
  const { errorName = "", reason = "" } = info;
  if (errorName === "OptimismPortal_AlreadyFinalized") return "finalized";
  if (errorName === "OptimismPortal_InvalidRootClaim" || errorName === "OptimismPortal_ProofNotOldEnough") return "needs-game-check";
  if (REPROVE_ERRORS.has(errorName) || REPROVE_REASONS.some((r) => r.test(reason))) return "ready-to-prove";
  if (WAIT_REASONS.some((r) => r.test(reason))) return "waiting-to-finalize";
  return null;
}

/** Stage of an already-proven withdrawal, from the portal's own checkWithdrawal. */
async function classifyProven(l1: ChainReader, withdrawalHash: Hex, submitter: Address): Promise<{ stage: WithdrawalStage; detail?: string }> {
  try {
    await l1.readContract({ address: OPTIMISM_PORTAL, abi: portalAbi, functionName: "checkWithdrawal", args: [withdrawalHash, submitter] });
    return { stage: "ready-to-finalize" };
  } catch (e) {
    const info = revertInfo(e);
    const mapped = classifyCheckRevert(info);
    if (mapped === null)
      throw new WithdrawalStatusError(
        `The portal rejected checkWithdrawal with ${info.errorName || info.reason || "an unrecognised error"}.`,
      );
    if (mapped !== "needs-game-check") return { stage: mapped };

    // InvalidRootClaim / ProofNotOldEnough: ask the anchor registry about the game the proof used.
    const [gameProxy]: [Address, bigint] = await l1.readContract({
      address: OPTIMISM_PORTAL,
      abi: portalAbi,
      functionName: "provenWithdrawals",
      args: [withdrawalHash, submitter],
    });
    const registry: Address = await l1.readContract({ address: OPTIMISM_PORTAL, abi: portalAbi, functionName: "anchorStateRegistry" });
    const read = (functionName: "isGameProper" | "isGameRespected" | "isGameFinalized"): Promise<boolean> =>
      l1.readContract({ address: registry, abi: anchorRegistryAbi, functionName, args: [gameProxy] });
    const proper: boolean = await read("isGameProper");
    // isGameRespected reverts on some older game contracts; treat unknown as respected.
    const respected: boolean = await read("isGameRespected").catch(() => true);
    const gameFinalized: boolean = await read("isGameFinalized");

    if (!proper || !respected)
      return { stage: "ready-to-prove", detail: "The dispute game your proof used was invalidated. Prove again against a current game." };
    if (!gameFinalized) return { stage: "waiting-to-finalize", detail: "Waiting for the dispute game to resolve and pass its finality delay." };
    if (info.errorName === "OptimismPortal_ProofNotOldEnough") return { stage: "waiting-to-finalize" };
    return { stage: "ready-to-prove", detail: "The dispute game resolved against the proof. Prove again against a current game." };
  }
}

/**
 * One-call status for a withdrawal identified by its L2 tx hash.
 * Reads the portal directly; selects and verifies dispute games itself.
 */
export async function getStatus(
  l1: L1StatusReader,
  l2: L2StatusReader,
  l2TxHash: Hash,
  opts: StatusOptions = {},
): Promise<WithdrawalStatus> {
  const nowSec = (opts.now ?? (() => Date.now() / 1000))();
  const { receipt, withdrawal } = await loadWithdrawal(l2, l2TxHash);
  const transfer = parseBridgeTransfer(receipt.logs as readonly RawLog[]);
  const base = { withdrawal, l2TxHash, l2BlockNumber: receipt.blockNumber, ...(transfer ? { transfer } : {}) };
  const hash = withdrawal.withdrawalHash;

  const finalized: boolean = await l1.readContract({ address: OPTIMISM_PORTAL, abi: portalAbi, functionName: "finalizedWithdrawals", args: [hash] });
  if (finalized) return mapStatus("finalized", undefined, base, nowSec);

  const submitter = await getProofSubmitter(l1, hash);
  if (submitter) {
    const { stage, detail } = await classifyProven(l1, hash, submitter);
    const timing =
      stage === "waiting-to-finalize"
        ? await l1.getTimeToFinalize({ withdrawalHash: hash, targetChain: optimism }).catch(() => undefined)
        : undefined;
    const status = mapStatus(stage, timing, base, nowSec);
    status.proofSubmitter = submitter;
    if (detail) status.detail = detail;
    return status;
  }

  const [games, l2Head] = await Promise.all([
    l1.getGames({ targetChain: optimism, limit: opts.gameLimit ?? DEFAULT_GAME_LIMIT }),
    l2.getBlockNumber(),
  ]);
  const game = await findProvableGame(l2, games, receipt.blockNumber, l2Head, opts.verifyGames ?? DEFAULT_VERIFY_GAMES);
  if (game) {
    const status = mapStatus("ready-to-prove", undefined, base, nowSec);
    status.game = game;
    if (!game.verified) status.detail = "The RPC could not serve eth_getProof, so the game's root claim was not verified locally.";
    return status;
  }
  return mapStatus("waiting-to-prove", estimateTimeToProve(games, receipt.blockNumber, l2Head, nowSec), base, nowSec);
}

// ---------------------------------------------------------------------------
// 5. Prove (L1)
// ---------------------------------------------------------------------------

/**
 * Submit the proof on Ethereum against a validated dispute game.
 * Throws NotReadyError when no game covers the withdrawal yet. Returns the L1 tx hash.
 */
export async function prove(
  l1Wallet: L1ProveWallet,
  l1Public: L1StatusReader,
  l2Public: L2ProofBuilder,
  l2TxHash: Hash,
  opts: Pick<StatusOptions, "gameLimit" | "verifyGames"> = {},
): Promise<Hash> {
  const { receipt, withdrawal } = await loadWithdrawal(l2Public, l2TxHash);
  const [games, l2Head] = await Promise.all([
    l1Public.getGames({ targetChain: optimism, limit: opts.gameLimit ?? DEFAULT_GAME_LIMIT }),
    l2Public.getBlockNumber(),
  ]);
  const game = await findProvableGame(l2Public, games, receipt.blockNumber, l2Head, opts.verifyGames ?? DEFAULT_VERIFY_GAMES);
  if (!game) throw new NotReadyError("No dispute game covers this withdrawal yet. Wait for the next state root, then prove.");
  const output: ProveOutput = {
    l2BlockNumber: game.l2BlockNumber,
    outputIndex: game.index,
    outputRoot: game.rootClaim,
    timestamp: game.timestamp,
  };
  const args = await l2Public.buildProveWithdrawal({ withdrawal, output });
  return l1Wallet.proveWithdrawal({ ...args, targetChain: optimism });
}

// ---------------------------------------------------------------------------
// 6. Finalize (L1)
// ---------------------------------------------------------------------------

/**
 * Release the tokens on Ethereum after the challenge window. Any funded wallet
 * may pay for this; tokens always go to the recipient fixed at initiation.
 * Returns the L1 tx hash.
 */
export async function finalize(
  l1Wallet: L1FinalizeWallet,
  l1Public: ChainReader,
  l2Public: L2ReceiptReader,
  l2TxHash: Hash,
): Promise<Hash> {
  const { withdrawal } = await loadWithdrawal(l2Public, l2TxHash);
  const submitter = await getProofSubmitter(l1Public, withdrawal.withdrawalHash);
  if (!submitter) throw new NotProvenError("This withdrawal has not been proven yet. Prove it first.");
  const self = l1Wallet.account ? getAddress(l1Wallet.account.address) : undefined;
  const params = { withdrawal, targetChain: optimism } as const;
  return submitter === self
    ? l1Wallet.finalizeWithdrawal(params)
    : l1Wallet.finalizeWithdrawal({ ...params, proofSubmitter: submitter });
}

// ---------------------------------------------------------------------------
// 7. Discovery
// ---------------------------------------------------------------------------

export interface FindOptions {
  /** Oldest block to scan (inclusive). Default: toBlock - chunkSize * maxChunks. */
  fromBlock?: bigint;
  /** Newest block to scan (inclusive). Default: latest. */
  toBlock?: bigint;
  /** eth_getLogs range per request. Default LOG_CHUNK_SIZE. */
  chunkSize?: bigint;
  /** Upper bound on requests when fromBlock is not given. Default 60 (~14 days at 2s blocks). */
  maxChunks?: number;
  /** Called after each chunk with the range just scanned (newest first). */
  onProgress?: (scannedFrom: bigint, scannedTo: bigint) => void;
}

/**
 * Scan the L2StandardBridge for ERC-20 withdrawals initiated by `account`.
 * Bounded, chunked, newest first. Public RPCs cap ranges, hence the chunking.
 */
export async function findWithdrawals(
  l2: LogReader,
  account: Address,
  opts: FindOptions = {},
): Promise<FoundWithdrawal[]> {
  const chunk = opts.chunkSize ?? LOG_CHUNK_SIZE;
  if (chunk <= 0n) throw new Error("chunkSize must be positive.");
  const toBlock = opts.toBlock ?? (await l2.getBlockNumber());
  const span = chunk * BigInt(opts.maxChunks ?? 60);
  const fromBlock = opts.fromBlock ?? (toBlock > span ? toBlock - span : 0n);
  if (fromBlock > toBlock) throw new Error("fromBlock is after toBlock.");

  const from = getAddress(account);
  const event = L2_STANDARD_BRIDGE_ABI[2];
  const out: FoundWithdrawal[] = [];

  let hi = toBlock;
  while (hi >= fromBlock) {
    const lo = hi - chunk + 1n > fromBlock ? hi - chunk + 1n : fromBlock;
    const logs = await l2.getLogs({ address: L2_STANDARD_BRIDGE, event, args: { from }, fromBlock: lo, toBlock: hi });
    const decoded = [...logs]
      .sort((a, b) => (a.blockNumber === b.blockNumber ? 0 : a.blockNumber > b.blockNumber ? -1 : 1))
      .flatMap((log) => {
        const t = parseBridgeTransfer([log]);
        return t ? [{ ...t, l2TxHash: log.transactionHash, blockNumber: log.blockNumber }] : [];
      });
    out.push(...decoded);
    opts.onProgress?.(lo, hi);
    if (lo === fromBlock) break;
    hi = lo - 1n;
  }
  return out;
}

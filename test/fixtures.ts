/**
 * Fixture registry: single source of truth for every test tier.
 * Mirrors the table in BUILD_PLAN.md. Add a one-line reason for each entry.
 * All values are real OP Mainnet / Ethereum state, verified against public RPCs
 * on 2026-09-03. Never edit an address to make a test pass; fix the code.
 */
import type { Address, Hash } from "viem";

// Fork endpoints (scripts/forks.sh)
export const L1_FORK_RPC = "http://127.0.0.1:8545";
export const L2_FORK_RPC = "http://127.0.0.1:9545";

// Tokens
/** Primary legacy fixture (pre-Bedrock L2StandardERC20, exposes l1Token()). */
export const ARROW_L2: Address = "0x78b3C724A2F663D11373C4a1978689271895256f";
/** Expected resolution of ARROW_L2. */
export const ARROW_L1: Address = "0x736609D310B5F925531B5ad895925CB0586F6241";
/** High-liquidity legacy token, 6 decimals both sides. */
export const USDC_E_L2: Address = "0x7F5c764cBc14f9669B88837ca1490cCa17c31607";
/** Native L2 token with no L1 route: must be rejected. */
export const OP_TOKEN: Address = "0x4200000000000000000000000000000000000042";

// Bridge contracts
/** Write target for withdrawals. */
export const L2_STANDARD_BRIDGE: Address = "0x4200000000000000000000000000000000000010";
/** Escrow holder on Ethereum. */
export const L1_STANDARD_BRIDGE: Address = "0x99C9fc46f92E8a1c0deC1b1747d010903E884bE1";

// Historical withdrawals (real, on-chain, immutable)
/**
 * A finalized ERC-20 withdrawal: USDT.e -> USDT, initiated in L2 block 126524755
 * (Oct 2024, post fault-proofs). getWithdrawalStatus on L1 returns "finalized".
 */
export const FINALIZED_WITHDRAWAL = {
  l2TxHash: "0xa336d23082c0223b18240346a32c892b624ffdb5710d63171aa0b5fd3e89aa0a" as Hash,
  l2Block: 126524755n,
  from: "0x7217F8A697713f6F7DE06CFcD80B76A2CbA375f0" as Address,
  to: "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as Address,
  l2Token: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58" as Address, // USDT.e
  l1Token: "0xdAC17F958D2ee523a2206206994597C13D831ec7" as Address, // USDT
  amount: 34000000000000n,
  withdrawalHash: "0x2e7c07e62ce9a9b95ca96422692125b9cf10e78137fc790b9ffca9e30a40d909" as Hash,
  /** portal.proofSubmitters(hash, 0): the recipient proved it itself. */
  proofSubmitter: "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as Address,
} as const;

/**
 * A second finalized withdrawal by an EOA that withdrew to itself (via Superbridge,
 * extraData "superbridge"). Used as the findWithdrawals ground truth: scanning
 * a narrow block window around l2Block for this account must return it.
 */
export const KNOWN_WITHDRAWAL = {
  l2TxHash: "0x8bd2da72e4905edeaba3d0d86371da2346824cb28e3ce72659dfdb6529f7808d" as Hash,
  l2Block: 126531763n,
  from: "0x440888714A6afeD60ff44e9975A96E6a36f7Fac4" as Address,
  to: "0x440888714A6afeD60ff44e9975A96E6a36f7Fac4" as Address,
  l2Token: "0xC52D7F23a2e460248Db6eE192Cb23dD12bDDCbf6" as Address,
  l1Token: "0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E" as Address,
  amount: 111270200000000000000000n,
} as const;

/**
 * Real ARROW holder on OP Mainnet, impersonated on the fork to exercise
 * buildWithdrawTx end to end. Largest EOA holder per explorer.optimism.io.
 */
export const ARROW_HOLDER: Address = "0x8645815DB6fdfdD412AE44A493037fc611E81B4a"; // EOA, 10,000,000 ARROW (explorer.optimism.io, 2026-09-03)

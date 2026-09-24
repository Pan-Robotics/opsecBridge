/**
 * Fixture registry: single source of truth for every test tier.
 * Mirrors the table in BUILD_PLAN.md. Add a one-line reason for each entry.
 * All values are real OP Mainnet / Ethereum state, verified against public RPCs
 * on 2026-09-03 and 2026-09-24. Never edit an address to make a test pass; fix the code.
 */
import type { Address, Hash, Hex } from "viem";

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

// Super-root era (portal 5.8.0, respected game type 9 = SUPER_CANNON_KONA, observed 2026-09-24)
/**
 * A real super-root dispute game. l2SequenceNumber() is an L2 TIMESTAMP;
 * extraData is the super-root preimage (0x01 || uint64 timestamp || uint256 chainId || bytes32 outputRoot)
 * and keccak256(extraData) == rootClaim. rootClaimByChainId(10) equals the output
 * root v0 of the L2 block at that timestamp, verified against eth_getProof.
 */
export const SUPER_GAME_20098 = {
  index: 20098n,
  proxy: "0x786DB3BAA6A692253271BC029d42Ffec8814fF7f" as Address,
  gameType: 9,
  /** 2026-09-24T19:44:29Z */
  l2Timestamp: 1790279069n,
  /** createdAt on L1, 2026-09-24T20:04:23Z */
  createdAt: 1790280263n,
  rootClaim: "0xb9212ce5a452abedce9bbc7148e6e6aefc51b6c41ac776b096a06aff81f0df29" as Hex,
  extraData:
    "0x01000000006ab57d9d000000000000000000000000000000000000000000000000000000000000000ac9fe0ffbb256ef5da5480b993450d020447c1fecb6c303e9e52cc947e6cd0e5f" as Hex,
  outputRoot: "0xc9fe0ffbb256ef5da5480b993450d020447c1fecb6c303e9e52cc947e6cd0e5f" as Hex,
  /** The L2 block whose timestamp is l2Timestamp. */
  l2Block: 157340146n,
} as const;

/**
 * A real ARROW withdrawal initiated after the super-root switch (2026-09-24 18:40 UTC).
 * Covered by SUPER_GAME_20098 and every later game, so it must never report
 * "waiting-to-prove" again; later stages depend on its owner proving it.
 */
export const PROVABLE_WITHDRAWAL = {
  l2TxHash: "0x4d3ec40e37e5bdd0023b347a55e4d8c3a8cedf5e1f760260d6e29835c73380aa" as Hash,
  l2Block: 157338225n,
  /** 2026-09-24T18:40:27Z */
  l2Timestamp: 1790275227n,
  from: "0x6c39d246A9d8EB2E02305042d5A8D7382296F71f" as Address,
  to: "0x6c39d246A9d8EB2E02305042d5A8D7382296F71f" as Address,
  l2Token: ARROW_L2,
  l1Token: ARROW_L1,
  amount: 19588910000000000000000n,
  withdrawalHash: "0x36db4441c4a5288d6d05b7caaa5a065b93eb8262aab726ea001e6935beb36ae6" as Hash,
} as const;

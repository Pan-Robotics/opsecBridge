/**
 * Which chain each bridge action needs the wallet on. Pure; unit-tested.
 *
 *   withdraw          -> OP Mainnet (10): L2StandardBridge.withdrawTo
 *   prove, finalize   -> Ethereum (1):    OptimismPortal
 *   resolve, track    -> reads only, no wallet chain requirement
 */
import { mainnet, optimism } from "viem/chains";

export type BridgeAction = "resolve" | "withdraw" | "prove" | "finalize" | "track";

export const L1_CHAIN_ID = mainnet.id; // 1
export const L2_CHAIN_ID = optimism.id; // 10
export type BridgeChainId = typeof L1_CHAIN_ID | typeof L2_CHAIN_ID;

export const CHAIN_LABEL: Record<BridgeChainId, string> = {
  [L1_CHAIN_ID]: "Ethereum",
  [L2_CHAIN_ID]: "OP Mainnet",
};

export interface ChainCheck {
  /** Chain the wallet must be on to sign this action; null for read-only actions. */
  required: BridgeChainId | null;
  /** True when a signing action needs the wallet to switch. */
  needsSwitch: boolean;
  /** Human label of the required chain, when there is one. */
  label?: string;
}

export function requiredChainId(action: BridgeAction): BridgeChainId | null {
  switch (action) {
    case "withdraw":
      return L2_CHAIN_ID;
    case "prove":
    case "finalize":
      return L1_CHAIN_ID;
    case "resolve":
    case "track":
      return null;
  }
}

/** Given the desired action and the wallet's current chain, say what has to happen. */
export function checkChain(action: BridgeAction, currentChainId: number | undefined): ChainCheck {
  const required = requiredChainId(action);
  if (required === null) return { required: null, needsSwitch: false };
  return { required, needsSwitch: currentChainId !== required, label: CHAIN_LABEL[required] };
}

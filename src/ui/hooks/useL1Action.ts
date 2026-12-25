import { useCallback, useState } from "react";
import { useWalletClient } from "wagmi";
import type { Hash } from "viem";
import { mainnet } from "viem/chains";
import { walletActionsL1 } from "viem/op-stack";
import { prove, finalize, type WithdrawalAction } from "../../lib/withdrawals.js";
import { classifyError, type UserError } from "../../lib/errors.js";
import { l1Public, l2Public } from "../clients.js";
import { track } from "../analytics.js";

export type L1ActionState =
  | { phase: "idle" }
  | { phase: "signing" }
  | { phase: "mining"; l1TxHash: Hash }
  | { phase: "done"; l1TxHash: Hash }
  | { phase: "error"; error: UserError; l1TxHash?: Hash };

/** Runs prove or finalize on Ethereum through the connected wallet. */
export function useL1Action(action: WithdrawalAction, l2TxHash: Hash, onDone?: () => void) {
  const { data: walletClient } = useWalletClient({ chainId: mainnet.id });
  const [state, setState] = useState<L1ActionState>({ phase: "idle" });

  const run = useCallback(async () => {
    if (!walletClient) return;
    const l1Wallet = walletClient.extend(walletActionsL1());
    setState({ phase: "signing" });
    let l1TxHash: Hash | undefined;
    try {
      l1TxHash =
        action === "prove"
          ? await prove(l1Wallet, l1Public, l2Public, l2TxHash)
          : await finalize(l1Wallet, l1Public, l2Public, l2TxHash);
      setState({ phase: "mining", l1TxHash });
      track(action === "prove" ? "prove_sent" : "finalize_sent");
      const receipt = await l1Public.waitForTransactionReceipt({ hash: l1TxHash });
      if (receipt.status !== "success") throw new Error(`Ethereum transaction reverted: ${l1TxHash}`);
      setState({ phase: "done", l1TxHash });
      onDone?.();
    } catch (e) {
      setState(l1TxHash ? { phase: "error", error: classifyError(e), l1TxHash } : { phase: "error", error: classifyError(e) });
    }
  }, [walletClient, action, l2TxHash, onDone]);

  const reset = useCallback(() => setState({ phase: "idle" }), []);
  return { state, run, reset, ready: Boolean(walletClient) };
}

/**
 * ARROW L2 -> L1 withdrawal: prove + finalize helper.
 *
 * Handles steps 2 and 3 of an OP Mainnet canonical withdrawal that was
 * already initiated on L2 (e.g. via withdrawTo on the L2StandardBridge
 * from Etherscan). Run it any time with the L2 tx hash; it inspects the
 * withdrawal status and does whatever is possible right now:
 *
 *   waiting-to-prove      -> tells you how long until provable (or waits)
 *   ready-to-prove        -> submits the prove tx on L1
 *   waiting-to-finalize   -> tells you time remaining in the 7-day window
 *   ready-to-finalize     -> submits the finalize tx on L1 (funds released)
 *   finalized             -> nothing to do
 *
 * Usage:
 *   PRIVATE_KEY=0x... npx tsx withdraw-finish.ts <l2TxHash> [--wait]
 *
 *   <l2TxHash>  hash of the withdrawTo transaction on OP Mainnet
 *   --wait      block until the next step is ready instead of exiting
 *
 * The signer only pays gas; it does NOT need to be the withdrawer or the
 * recipient. Funds always go to the _to address set at initiation.
 *
 * Optional env:
 *   L1_RPC (default: https://ethereum-rpc.publicnode.com)
 *   L2_RPC (default: https://mainnet.optimism.io)
 */

import {
  createPublicClient,
  createWalletClient,
  http,
  formatEther,
  type Hash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { mainnet, optimism } from "viem/chains";
import {
  publicActionsL1,
  publicActionsL2,
  walletActionsL1,
  getWithdrawals,
} from "viem/op-stack";

const l2TxHash = process.argv[2] as Hash | undefined;
const wait = process.argv.includes("--wait");

if (!l2TxHash || !/^0x[0-9a-fA-F]{64}$/.test(l2TxHash)) {
  console.error("Usage: PRIVATE_KEY=0x... npx tsx withdraw-finish.ts <l2TxHash> [--wait]");
  process.exit(1);
}
const pk = process.env.PRIVATE_KEY as `0x${string}` | undefined;
if (!pk) {
  console.error("Set PRIVATE_KEY (L1 gas payer; any funded EOA works).");
  process.exit(1);
}

const account = privateKeyToAccount(pk);

const l1Public = createPublicClient({
  chain: mainnet,
  transport: http(process.env.L1_RPC ?? "https://ethereum-rpc.publicnode.com"),
}).extend(publicActionsL1());

const l2Public = createPublicClient({
  chain: optimism,
  transport: http(process.env.L2_RPC ?? "https://mainnet.optimism.io"),
}).extend(publicActionsL2());

const l1Wallet = createWalletClient({
  account,
  chain: mainnet,
  transport: http(process.env.L1_RPC ?? "https://ethereum-rpc.publicnode.com"),
}).extend(walletActionsL1());

const hours = (s: number) => (s / 3600).toFixed(1);

async function main() {
  console.log(`Signer (gas payer): ${account.address}`);
  console.log(`L2 withdrawal tx:   ${l2TxHash}\n`);

  const receipt = await l2Public.getTransactionReceipt({ hash: l2TxHash! });
  if (receipt.status !== "success") throw new Error("L2 tx reverted; nothing to prove.");

  const [withdrawal] = getWithdrawals(receipt);
  if (!withdrawal) throw new Error("No withdrawal message found in this tx (wrong hash?).");

  const status = await l1Public.getWithdrawalStatus({
    receipt,
    targetChain: optimism,
  });
  console.log(`Status: ${status}`);

  switch (status) {
    case "waiting-to-prove": {
      const { seconds } = await l1Public.getTimeToProve({ receipt, targetChain: optimism });
      console.log(`Not yet provable. ~${hours(seconds)}h until the state output lands on L1.`);
      if (!wait) return console.log("Re-run later, or pass --wait.");
      console.log("Waiting for provability...");
      // fall through to prove after waiting
      const proveArgs = await l1Public.waitToProve({ receipt, targetChain: optimism });
      await prove(proveArgs.withdrawal, proveArgs.output);
      return;
    }
    case "ready-to-prove": {
      const proveArgs = await l1Public.waitToProve({ receipt, targetChain: optimism }); // resolves immediately
      await prove(proveArgs.withdrawal, proveArgs.output);
      return;
    }
    case "waiting-to-finalize": {
      const { seconds } = await l1Public.getTimeToFinalize({
        withdrawalHash: withdrawal.withdrawalHash,
        targetChain: optimism,
      });
      console.log(`Proved. Challenge window remaining: ~${hours(seconds)}h (~${(seconds / 86400).toFixed(1)} days).`);
      if (!wait) return console.log("Re-run after the window, or pass --wait (process must stay alive).");
      await l1Public.waitToFinalize({ withdrawalHash: withdrawal.withdrawalHash, targetChain: optimism });
      await finalize();
      return;
    }
    case "ready-to-finalize": {
      await finalize();
      return;
    }
    case "finalized":
      console.log("Already finalized. Tokens were released to the _to address on L1.");
      return;
    default:
      console.log(`Unhandled status: ${status}`);
  }

  async function prove(w: any, output: any) {
    const args = await l2Public.buildProveWithdrawal({ withdrawal: w, output });
    const gas = await l1Public.estimateProveWithdrawalGas({ ...args, account });
    console.log(`Submitting prove tx (est. gas ${gas})...`);
    const hash = await l1Wallet.proveWithdrawal(args);
    console.log(`Prove tx: https://etherscan.io/tx/${hash}`);
    const rcpt = await l1Public.waitForTransactionReceipt({ hash });
    console.log(`Prove ${rcpt.status}. Fee: ${formatEther(rcpt.gasUsed * rcpt.effectiveGasPrice)} ETH`);
    console.log("7-day challenge window starts now. Re-run this script after it elapses to finalize.");
  }

  async function finalize() {
    console.log("Submitting finalize tx...");
    const hash = await l1Wallet.finalizeWithdrawal({
      targetChain: optimism,
      withdrawal: withdrawal!, // guarded above; closure does not narrow
      account,
    });
    console.log(`Finalize tx: https://etherscan.io/tx/${hash}`);
    const rcpt = await l1Public.waitForTransactionReceipt({ hash });
    console.log(`Finalize ${rcpt.status}. ARROW released to the recipient set at initiation.`);
  }
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

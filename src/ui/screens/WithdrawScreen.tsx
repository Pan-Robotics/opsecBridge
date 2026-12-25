import { useEffect, useState, type FormEvent } from "react";
import { useAccount, useReadContract, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { erc20Abi, getAddress, isAddress, type Address, type Hash } from "viem";
import type { Route } from "../../lib/route.js";
import { buildWithdrawTx } from "../../lib/withdrawals.js";
import { validateWithdrawForm } from "../../lib/withdrawForm.js";
import { checkChain, L2_CHAIN_ID } from "../../lib/chains.js";
import { classifyError, type UserError } from "../../lib/errors.js";
import { formatAmount } from "../../lib/format.js";
import { fromBaseUnits } from "../../lib/amounts.js";
import { useResolve } from "../hooks/useResolve.js";
import ErrorPanel from "../components/ErrorPanel.js";
import RouteCard from "../components/RouteCard.js";
import { Field, Pill, Skeleton, Spinner, TxLink } from "../components/primitives.js";
import { track } from "../analytics.js";


export default function WithdrawScreen({
  params,
  navigate,
}: {
  params: Record<string, string>;
  navigate: (route: Route, params?: Record<string, string | undefined>) => void;
}) {
  const token: Address | undefined = params.token && isAddress(params.token) ? getAddress(params.token) : undefined;
  const route = useResolve(token);
  const { address, chainId } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const check = checkChain("withdraw", chainId);

  const balance = useReadContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: L2_CHAIN_ID,
    query: { enabled: Boolean(token && address), refetchInterval: 30_000 },
  });

  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [recipientTouched, setRecipientTouched] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [txHash, setTxHash] = useState<Hash>();
  const [submitError, setSubmitError] = useState<UserError>();
  const { writeContractAsync, isPending: signing } = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: txHash, chainId: L2_CHAIN_ID });

  useEffect(() => {
    if (address && !recipientTouched) setRecipient(address);
  }, [address, recipientTouched]);

  const form = route.data
    ? validateWithdrawForm({
        amount,
        recipient,
        confirmedRecipient: confirmed,
        decimals: route.data.decimals,
        walletBalance: balance.data,
        l1Escrow: route.data.l1EscrowBalance,
        connected: address,
      })
    : undefined;

  const showFieldErrors = amount.trim() !== "" || recipientTouched;

  function setMax() {
    if (!route.data || balance.data === undefined) return;
    const max = balance.data < route.data.l1EscrowBalance ? balance.data : route.data.l1EscrowBalance;
    setAmount(fromBaseUnits(max, route.data.decimals));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!route.data || !form?.ok || form.amountBase === undefined || !form.recipient) return;
    setSubmitError(undefined);
    try {
      const tx = buildWithdrawTx(route.data, form.recipient, form.amountBase);
      const hash = await writeContractAsync({
        address: tx.address,
        abi: tx.abi,
        functionName: tx.functionName,
        args: tx.args,
        chainId: tx.chainId,
      });
      setTxHash(hash);
      track("withdraw_sent", route.data.symbol);
    } catch (err) {
      setSubmitError(classifyError(err));
    }
  }

  if (!token) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-white">Withdraw</h1>
        <div className="card text-sm text-muted">
          Resolve a token first so the route can be verified.{" "}
          <button className="text-brand hover:text-brand2" onClick={() => navigate("resolve")}>
            Go to Resolve &rarr;
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Withdraw to Ethereum</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Step 1 of 3. This burns the tokens on OP Mainnet and opens a withdrawal through the canonical bridge. After a state root covers it you prove it on Ethereum, wait the 7-day challenge window, then finalize. Track handles steps 2 and 3.
        </p>
      </div>

      {route.isLoading && <Skeleton lines={5} />}
      {route.error && <ErrorPanel error={classifyError(route.error)} onRetry={() => void route.refetch()} />}

      {route.data && (
        <>
          <RouteCard route={route.data} />

          {txHash ? (
            <div className="card space-y-3 border-emerald-500/40">
              <div className="flex flex-wrap items-center gap-3">
                <Pill tone="green">Withdrawal initiated</Pill>
                {receipt.isLoading && <Spinner label="Waiting for OP Mainnet confirmation..." />}
                {receipt.data?.status === "success" && <span className="text-sm text-emerald-300">Confirmed on OP Mainnet.</span>}
                {receipt.data?.status === "reverted" && <span className="text-sm text-rose-300">The transaction reverted.</span>}
              </div>
              <div>
                <div className="text-xs uppercase tracking-wide text-muted">L2 transaction</div>
                <TxLink chain="l2" hash={txHash} label={txHash} />
              </div>
              <p className="text-sm text-muted">
                Save this hash. It is the only key you need to prove and finalize later, from any wallet.
              </p>
              <button className="btn" onClick={() => navigate("track", { tx: txHash })}>
                Track it &rarr;
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="card space-y-4">
              {form?.errors.wallet && <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">{form.errors.wallet}</div>}

              <Field
                label={`Amount (${route.data.symbol})`}
                error={showFieldErrors ? form?.errors.amount : undefined}
                hint={
                  balance.data !== undefined ? (
                    <>
                      Wallet balance: <span className="mono text-ink">{formatAmount(balance.data, route.data.decimals, 6)}</span>. Escrow on L1:{" "}
                      <span className="mono text-ink">{formatAmount(route.data.l1EscrowBalance, route.data.decimals)}</span>.
                    </>
                  ) : address ? (
                    "Loading balance..."
                  ) : (
                    "Connect a wallet to load your balance."
                  )
                }
              >
                <div className="flex gap-2">
                  <input className="input" inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
                  <button type="button" className="btn-ghost shrink-0" onClick={setMax} disabled={balance.data === undefined}>
                    Max
                  </button>
                </div>
              </Field>

              <Field label="Recipient on Ethereum" error={recipientTouched ? form?.errors.recipient : undefined} hint="Defaults to the connected wallet. Must be an address you control on Ethereum mainnet.">
                <input
                  className="input"
                  placeholder="0x..."
                  value={recipient}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => {
                    setRecipientTouched(true);
                    setRecipient(e.target.value);
                  }}
                />
              </Field>

              {form?.warnings.map((w) => (
                <div key={w} className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                  {w}
                </div>
              ))}

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-edge bg-panel2/60 p-3 text-sm">
                <input type="checkbox" className="mt-1 accent-brand" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>
                  I understand the recipient is <strong className="text-white">immutable after submission</strong>. The bridge will release {route.data.l1Symbol} only to this address on Ethereum, there is no cancel, and it must be an address I control (not an exchange deposit address, not a contract that cannot hold ERC-20s).
                </span>
              </label>

              {submitError && <ErrorPanel error={submitError} onRetry={() => setSubmitError(undefined)} />}

              {address && check.needsSwitch ? (
                <button type="button" className="btn w-full" disabled={switching} onClick={() => switchChain({ chainId: L2_CHAIN_ID })}>
                  {switching ? "Switching..." : `Switch to ${check.label}`}
                </button>
              ) : (
                <button type="submit" className="btn w-full" disabled={!form?.ok || signing}>
                  {signing ? "Confirm in wallet..." : `Withdraw ${amount.trim() || ""} ${route.data.symbol} to Ethereum`}
                </button>
              )}
            </form>
          )}
        </>
      )}
    </div>
  );
}

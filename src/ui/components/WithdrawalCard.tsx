import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useReadContracts, useSwitchChain } from "wagmi";
import { erc20Abi, type Hash } from "viem";
import { getStatus, type FoundWithdrawal, type WithdrawalAction } from "../../lib/withdrawals.js";
import { buildTimeline, STAGE_LABEL } from "../../lib/timeline.js";
import { checkChain, L1_CHAIN_ID } from "../../lib/chains.js";
import { classifyError } from "../../lib/errors.js";
import { formatAmount, formatDuration } from "../../lib/format.js";
import { withRetry } from "../../lib/retry.js";
import { l1Public, l2Public } from "../clients.js";
import { useL1Action } from "../hooks/useL1Action.js";
import { useNow } from "../hooks/useNow.js";
import ErrorPanel from "./ErrorPanel.js";
import Timeline from "./Timeline.js";
import { AddressLink, Pill, Skeleton, Spinner, TxLink } from "./primitives.js";

const STAGE_TONE = {
  "waiting-to-prove": "slate",
  "ready-to-prove": "gold",
  "waiting-to-finalize": "amber",
  "ready-to-finalize": "gold",
  finalized: "green",
} as const;

export default function WithdrawalCard({ l2TxHash, hint }: { l2TxHash: Hash; hint?: FoundWithdrawal }) {
  const status = useQuery({
    queryKey: ["status", l2TxHash],
    queryFn: () => withRetry(() => getStatus(l1Public, l2Public, l2TxHash), { retries: 2 }),
    retry: false,
    refetchInterval: (q) => (q.state.data?.stage === "finalized" ? false : 60_000),
  });

  const transfer = status.data?.transfer ?? hint;
  const meta = useReadContracts({
    contracts: transfer
      ? [
          { address: transfer.l2Token, abi: erc20Abi, functionName: "symbol", chainId: 10 },
          { address: transfer.l2Token, abi: erc20Abi, functionName: "decimals", chainId: 10 },
        ]
      : [],
    query: { enabled: Boolean(transfer), staleTime: Infinity },
  });
  const symbol = meta.data?.[0]?.result as string | undefined;
  const decimals = meta.data?.[1]?.result as number | undefined;

  const now = useNow();
  const remaining = useMemo(() => {
    if (!status.data?.secondsRemaining) return undefined;
    const elapsed = now - Math.floor(status.dataUpdatedAt / 1000);
    return Math.max(0, status.data.secondsRemaining - elapsed);
  }, [status.data, status.dataUpdatedAt, now]);

  // When a countdown hits zero, refetch so the action button appears.
  useEffect(() => {
    if (remaining === 0 && status.data && !status.isFetching) void status.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining === 0]);

  const steps = status.data ? buildTimeline({ stage: status.data.stage, secondsRemaining: remaining }) : [];

  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-wide text-muted">L2 withdrawal tx</div>
          <TxLink chain="l2" hash={l2TxHash} />
        </div>
        {status.data && <Pill tone={STAGE_TONE[status.data.stage]}>{STAGE_LABEL[status.data.stage]}</Pill>}
        {status.isFetching && !status.isLoading && <span className="text-xs text-muted">refreshing</span>}
      </div>

      {transfer && (
        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-muted">Amount</div>
            <div className="font-semibold text-white">
              {decimals !== undefined ? formatAmount(transfer.amount, decimals) : transfer.amount.toString()} {symbol ?? ""}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wide text-muted">Token L2 &rarr; L1</div>
            <AddressLink chain="l2" address={transfer.l2Token} /> &rarr; <AddressLink chain="l1" address={transfer.l1Token} />
          </div>
          <div>
            <div className="text-xs uppercase tracking-wide text-muted">Recipient on Ethereum</div>
            <AddressLink chain="l1" address={transfer.to} />
          </div>
        </div>
      )}

      {status.isLoading && <Skeleton lines={4} />}
      {status.error && <ErrorPanel error={classifyError(status.error)} onRetry={() => void status.refetch()} />}

      {status.data && (
        <div className="grid gap-6 md:grid-cols-[1fr_auto]">
          <Timeline steps={steps} />
          <div className="md:w-64">
            {remaining !== undefined && remaining > 0 && (
              <div className="mb-3 rounded-lg border border-edge bg-panel2/60 p-3 text-center">
                <div className="text-xs uppercase tracking-wide text-muted">Countdown</div>
                <div className="mono text-lg font-semibold text-white">{formatDuration(remaining)}</div>
              </div>
            )}
            {status.data.detail && <p className="mb-3 text-xs text-amber-200">{status.data.detail}</p>}
            {status.data.game && (
              <p className="mb-3 text-xs text-muted">
                Proof target: dispute game #{status.data.game.index.toString()}, L2 block {status.data.game.proofBlockNumber.toString()}
                {status.data.game.usesSuperRoots ? ` (super root at L2 time ${status.data.game.l2BlockNumber.toString()})` : ""}
                {status.data.game.verified ? ", output root verified against L2 state." : "."}
              </p>
            )}
            {status.data.action && <ActionButton action={status.data.action} l2TxHash={l2TxHash} onDone={() => void status.refetch()} />}
            {status.data.stage === "finalized" && (
              <p className="text-xs text-muted">Tokens were released to the recipient on Ethereum. Nothing left to do.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ActionButton({ action, l2TxHash, onDone }: { action: WithdrawalAction; l2TxHash: Hash; onDone: () => void }) {
  const { address, chainId } = useAccount();
  const { switchChain, isPending: switching } = useSwitchChain();
  const check = checkChain(action, chainId);
  const { state, run, reset, ready } = useL1Action(action, l2TxHash, onDone);
  const verb = action === "prove" ? "Prove" : "Finalize";

  if (!address) return <p className="text-xs text-muted">Connect a wallet with ETH on Ethereum to {verb.toLowerCase()} this withdrawal. It only pays gas; tokens go to the recipient fixed at initiation.</p>;

  if (state.phase === "signing") return <Spinner label={`Confirm ${verb.toLowerCase()} in your wallet...`} />;
  if (state.phase === "mining")
    return (
      <div className="space-y-2">
        <Spinner label="Waiting for Ethereum confirmation..." />
        <TxLink chain="l1" hash={state.l1TxHash} />
      </div>
    );
  if (state.phase === "done")
    return (
      <div className="space-y-2 text-sm">
        <Pill tone="green">{verb} confirmed</Pill>
        <div>
          <TxLink chain="l1" hash={state.l1TxHash} />
        </div>
      </div>
    );
  if (state.phase === "error")
    return (
      <div className="space-y-2">
        <ErrorPanel error={state.error} onRetry={reset} />
        {state.l1TxHash && <TxLink chain="l1" hash={state.l1TxHash} />}
      </div>
    );

  if (check.needsSwitch)
    return (
      <button className="btn w-full" disabled={switching} onClick={() => switchChain({ chainId: L1_CHAIN_ID })}>
        {switching ? "Switching..." : `Switch to ${check.label} to ${verb.toLowerCase()}`}
      </button>
    );

  return (
    <button className="btn w-full" disabled={!ready} onClick={() => void run()}>
      {verb} on Ethereum
    </button>
  );
}

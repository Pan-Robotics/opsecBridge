import { useState, type FormEvent } from "react";
import { useAccount } from "wagmi";
import type { Hash } from "viem";
import type { Route } from "../../lib/route.js";
import { findWithdrawals, LOG_CHUNK_SIZE, type FoundWithdrawal } from "../../lib/withdrawals.js";
import { classifyError, type UserError } from "../../lib/errors.js";
import { l2Public } from "../clients.js";
import ErrorPanel from "../components/ErrorPanel.js";
import WithdrawalCard from "../components/WithdrawalCard.js";
import { Field } from "../components/primitives.js";

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
/** 60 chunks of 10k blocks is about 14 days at 2s blocks. */
const CHUNKS_PER_SCAN = 60;

interface ScanState {
  running: boolean;
  found: FoundWithdrawal[];
  head?: bigint;
  /** Oldest block scanned so far. */
  scannedTo?: bigint;
  progress: number;
  error?: UserError;
}

export default function TrackScreen({
  params,
  navigate,
}: {
  params: Record<string, string>;
  navigate: (route: Route, params?: Record<string, string | undefined>) => void;
}) {
  const tx = params.tx && HASH_RE.test(params.tx) ? (params.tx as Hash) : undefined;
  const [input, setInput] = useState(params.tx ?? "");
  const { address } = useAccount();
  const [scan, setScan] = useState<ScanState>({ running: false, found: [], progress: 0 });

  const trimmed = input.trim();
  const inputError = trimmed && !HASH_RE.test(trimmed) ? "Expected a 32-byte transaction hash." : undefined;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (HASH_RE.test(trimmed)) navigate("track", { tx: trimmed });
  }

  async function runScan(more: boolean) {
    if (!address) return;
    setScan((s) => ({ ...s, running: true, progress: 0, error: undefined }));
    try {
      const head = scan.head ?? (await l2Public.getBlockNumber());
      const toBlock = more && scan.scannedTo !== undefined ? scan.scannedTo - 1n : head;
      const span = LOG_CHUNK_SIZE * BigInt(CHUNKS_PER_SCAN);
      const fromBlock = toBlock > span ? toBlock - span + 1n : 0n;
      const found = await findWithdrawals(l2Public, address, {
        fromBlock,
        toBlock,
        onProgress: (lo) => setScan((s) => ({ ...s, progress: s.progress + 1, scannedTo: lo })),
      });
      setScan((s) => {
        const seen = new Set(s.found.map((f) => f.l2TxHash));
        const merged = [...s.found, ...found.filter((f) => !seen.has(f.l2TxHash))];
        return { ...s, running: false, head, scannedTo: fromBlock, found: merged };
      });
    } catch (e) {
      setScan((s) => ({ ...s, running: false, error: classifyError(e) }));
    }
  }

  const daysScanned = scan.head !== undefined && scan.scannedTo !== undefined ? Number((scan.head - scan.scannedTo) * 2n) / 86400 : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Track, prove, finalize</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Steps 2 and 3. Paste the L2 withdrawal transaction hash, or scan the connected wallet for withdrawals it initiated. Prove and finalize run on Ethereum and can be paid by any wallet.
        </p>
      </div>

      <form onSubmit={onSubmit} className="card space-y-3">
        <Field label="L2 withdrawal transaction hash (OP Mainnet)" error={inputError}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className="input" placeholder="0x..." value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoComplete="off" />
            <button className="btn shrink-0" type="submit" disabled={!trimmed || Boolean(inputError)}>
              Track
            </button>
          </div>
        </Field>
      </form>

      {tx && <WithdrawalCard key={tx} l2TxHash={tx} />}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold text-white">Your withdrawals</h2>
          {address ? (
            <button className="btn-ghost !py-1.5 text-xs" disabled={scan.running} onClick={() => void runScan(scan.scannedTo !== undefined)}>
              {scan.running
                ? `Scanning... ${scan.progress}/${CHUNKS_PER_SCAN}`
                : scan.scannedTo !== undefined
                  ? "Scan 14 more days back"
                  : "Scan the last 14 days"}
            </button>
          ) : (
            <span className="text-xs text-muted">Connect a wallet to scan for withdrawals it initiated.</span>
          )}
          {scan.scannedTo !== undefined && !scan.running && (
            <span className="text-xs text-muted">
              Scanned about {daysScanned.toFixed(0)} days back to block {scan.scannedTo.toString()}.
            </span>
          )}
        </div>
        {scan.running && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-edge">
            <div className="h-full bg-brand transition-all" style={{ width: `${(scan.progress / CHUNKS_PER_SCAN) * 100}%` }} />
          </div>
        )}
        {scan.error && <ErrorPanel error={scan.error} onRetry={() => void runScan(scan.scannedTo !== undefined)} />}
        {scan.found.length === 0 && scan.scannedTo !== undefined && !scan.running && (
          <div className="card text-sm text-muted">No ERC-20 withdrawals from this wallet in the scanned range. Older ones: scan further back, or paste the tx hash above.</div>
        )}
        {scan.found
          .filter((f) => f.l2TxHash !== tx)
          .map((f) => (
            <WithdrawalCard key={f.l2TxHash} l2TxHash={f.l2TxHash} hint={f} />
          ))}
      </section>
    </div>
  );
}

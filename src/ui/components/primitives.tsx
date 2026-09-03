import type { ReactNode } from "react";
import { explorerAddress, explorerTx, shortAddress } from "../../lib/format.js";

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
      {error ? <div className="mt-1 text-xs text-rose-300">{error}</div> : hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

export function AddressLink({ chain, address, full = false }: { chain: "l1" | "l2"; address: string; full?: boolean }) {
  return (
    <a href={explorerAddress(chain, address)} target="_blank" rel="noopener noreferrer" className="mono text-sm text-brand hover:text-brand2" title={address}>
      {full ? address : shortAddress(address)}
    </a>
  );
}

export function TxLink({ chain, hash, label }: { chain: "l1" | "l2"; hash: string; label?: string }) {
  return (
    <a href={explorerTx(chain, hash)} target="_blank" rel="noopener noreferrer" className="mono text-sm text-brand hover:text-brand2 break-all" title={hash}>
      {label ?? shortAddress(hash, 10, 8)}
    </a>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-edge border-t-brand" />
      {label ?? "Loading..."}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="card animate-pulse space-y-3">
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="h-4 rounded bg-panel2" style={{ width: `${90 - i * 15}%` }} />
      ))}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-lg border border-edge bg-panel2/60 p-3">
      <div className="text-xs uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 break-all text-sm font-semibold text-white">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Pill({ tone, children }: { tone: "gold" | "green" | "sky" | "rose" | "slate" | "amber"; children: ReactNode }) {
  const cls = {
    gold: "border-brand2/30 bg-brand2/15 text-brand2",
    green: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
    sky: "border-sky-500/30 bg-sky-500/15 text-sky-300",
    rose: "border-rose-500/30 bg-rose-500/15 text-rose-300",
    amber: "border-amber-500/30 bg-amber-500/15 text-amber-300",
    slate: "border-slate-500/30 bg-slate-500/15 text-slate-300",
  }[tone];
  return <span className={`pill border ${cls}`}>{children}</span>;
}

import type { UserError } from "../../lib/errors.js";

export default function ErrorPanel({ error, onRetry }: { error: UserError; onRetry?: () => void }) {
  const fatal = !error.retryable;
  return (
    <div className={`w-full rounded-xl border p-5 ${fatal ? "border-rose-500/40 bg-rose-500/10" : "border-amber-500/40 bg-amber-500/10"}`} role="alert">
      <div className={`font-orbitron text-sm font-bold ${fatal ? "text-rose-300" : "text-amber-300"}`}>{error.title}</div>
      <p className="mt-2 text-sm text-ink">{error.message}</p>
      {onRetry && error.retryable && (
        <button className="btn-ghost mt-4 !py-1.5 text-xs" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

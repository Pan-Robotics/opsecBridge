import { useState, type FormEvent } from "react";
import { getAddress, isAddress, type Address } from "viem";
import type { Route } from "../../lib/route.js";
import { classifyError } from "../../lib/errors.js";
import { useResolve } from "../hooks/useResolve.js";
import ErrorPanel from "../components/ErrorPanel.js";
import RouteCard from "../components/RouteCard.js";
import { Field, Skeleton } from "../components/primitives.js";

const EXAMPLES: { label: string; address: Address }[] = [
  { label: "ARROW (legacy)", address: "0x78b3C724A2F663D11373C4a1978689271895256f" },
  { label: "USDC.e (legacy)", address: "0x7F5c764cBc14f9669B88837ca1490cCa17c31607" },
];

export default function ResolveScreen({
  params,
  navigate,
}: {
  params: Record<string, string>;
  navigate: (route: Route, params?: Record<string, string | undefined>) => void;
}) {
  const initial = params.token && isAddress(params.token) ? getAddress(params.token) : undefined;
  const [input, setInput] = useState(params.token ?? "");
  const [token, setToken] = useState<Address | undefined>(initial);
  const q = useResolve(token);

  const trimmed = input.trim();
  const inputError = trimmed && !isAddress(trimmed) ? "Not a valid address." : undefined;

  function resolve(addr: string) {
    if (!isAddress(addr)) return;
    const a = getAddress(addr);
    setInput(a);
    setToken(a);
    navigate("resolve", { token: a });
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    resolve(trimmed);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Resolve a token</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted">
          Paste the token's address on OP Mainnet. The resolver detects the bridge interface (legacy l1Token() or modern remoteToken()),
          verifies the L1 counterpart has code and matching decimals, and reads the L1 escrow so you know a withdrawal can actually be paid out.
        </p>
      </div>

      <form onSubmit={onSubmit} className="card space-y-3">
        <Field label="L2 token address (OP Mainnet)" error={inputError}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input className="input" placeholder="0x..." value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} autoComplete="off" />
            <button className="btn shrink-0" type="submit" disabled={!trimmed || Boolean(inputError) || q.isFetching}>
              {q.isFetching ? "Resolving..." : "Resolve"}
            </button>
          </div>
        </Field>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          Try:
          {EXAMPLES.map((ex) => (
            <button key={ex.address} type="button" className="pill border border-edge bg-panel2 text-ink hover:border-brand" onClick={() => resolve(ex.address)}>
              {ex.label}
            </button>
          ))}
        </div>
      </form>

      {q.isLoading && <Skeleton lines={5} />}
      {q.error && <ErrorPanel error={classifyError(q.error)} onRetry={() => void q.refetch()} />}
      {q.data && <RouteCard route={q.data} onWithdraw={() => navigate("withdraw", { token: q.data.l2Token })} />}
    </div>
  );
}

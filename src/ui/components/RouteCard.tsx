import type { ResolvedRoute } from "../../lib/resolver.js";
import { formatAmount } from "../../lib/format.js";
import { AddressLink, Pill, Stat } from "./primitives.js";

export default function RouteCard({ route, onWithdraw }: { route: ResolvedRoute; onWithdraw?: () => void }) {
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-xl font-bold text-white">
          {route.symbol} <span className="text-sm font-normal text-muted">{route.name}</span>
        </h2>
        <Pill tone={route.kind === "legacy" ? "gold" : "sky"}>{route.kind === "legacy" ? "legacy L2StandardERC20" : "modern OptimismMintableERC20"}</Pill>
        <Pill tone="green">standard bridge</Pill>
        {onWithdraw && (
          <button className="btn ml-auto" onClick={onWithdraw}>
            Withdraw {route.symbol} &rarr;
          </button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="L2 token (OP Mainnet)" value={<AddressLink chain="l2" address={route.l2Token} full />} sub={`${route.decimals} decimals`} />
        <Stat label="L1 token (Ethereum)" value={<AddressLink chain="l1" address={route.l1Token} full />} sub={`${route.l1Symbol}, ${route.l1Decimals} decimals`} />
        <Stat label="L2 bridge" value={<AddressLink chain="l2" address={route.l2Bridge} full />} sub="L2StandardBridge predeploy" />
        <Stat
          label="L1 escrow balance"
          value={`${formatAmount(route.l1EscrowBalance, route.decimals)} ${route.l1Symbol}`}
          sub="Held by the L1StandardBridge. Max instantly-solvent withdrawal."
        />
      </div>

      {route.warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          {route.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      {route.kind === "legacy" && (
        <p className="text-xs text-muted">
          This token predates Bedrock and exposes l1Token() instead of remoteToken(), so Superbridge and similar UIs cannot see it. The on-chain route is intact.
        </p>
      )}
    </div>
  );
}

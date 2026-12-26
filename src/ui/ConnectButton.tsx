import { useAccount, useConnect, useDisconnect, useChainId } from "wagmi";
import { CHAIN_LABEL, type BridgeChainId } from "../lib/chains.js";
import { shortAddress } from "../lib/format.js";

export default function ConnectButton() {
  const { address, isConnected, chain } = useAccount();
  const chainId = useChainId();
  const { connectors, connect, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected && address) {
    const label = chain ? (CHAIN_LABEL[chain.id as BridgeChainId] ?? chain.name) : `chain ${chainId} (unsupported)`;
    return (
      <div className="flex items-center gap-2">
        <span className={`pill border ${chain ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300" : "border-rose-500/30 bg-rose-500/15 text-rose-300"}`}>
          {label}
        </span>
        <span className="mono text-sm text-ink" title={address}>
          {shortAddress(address)}
        </span>
        <button className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => disconnect()}>
          Disconnect
        </button>
      </div>
    );
  }

  const primary = connectors[0];
  return (
    <div className="flex items-center gap-2">
      {connectors.map((c) => (
        <button key={c.uid} className={c === primary ? "btn" : "btn-ghost"} disabled={isPending} onClick={() => connect({ connector: c })}>
          {isPending ? "Connecting..." : c.name === "Injected" ? "Connect wallet" : `Connect ${c.name}`}
        </button>
      ))}
      {error && <span className="text-xs text-rose-300">{error.message.split("\n")[0]}</span>}
    </div>
  );
}

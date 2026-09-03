/**
 * RPC endpoint selection. Env-provided URLs first (Alchemy/Infura keys in
 * production), then public fallbacks, de-duplicated. Pure; unit-tested.
 * Public lists verified reachable 2026-09-03 (eth.llamarpc.com was down: 521).
 */
export interface RpcEnv {
  VITE_L1_RPC?: string | undefined;
  VITE_L2_RPC?: string | undefined;
}

export const PUBLIC_L1_RPCS = [
  "https://ethereum-rpc.publicnode.com",
  "https://eth.drpc.org",
  "https://1rpc.io/eth",
] as const;

export const PUBLIC_L2_RPCS = [
  "https://mainnet.optimism.io",
  "https://optimism-rpc.publicnode.com",
  "https://optimism.drpc.org",
] as const;

function isHttpUrl(u: string | undefined): u is string {
  if (!u) return false;
  try {
    const p = new URL(u).protocol;
    return p === "https:" || p === "http:";
  } catch {
    return false;
  }
}

/** Ordered, de-duplicated list of endpoints for a chain: env override first. */
export function rpcUrls(chain: "l1" | "l2", env: RpcEnv = {}): string[] {
  const override = (chain === "l1" ? env.VITE_L1_RPC : env.VITE_L2_RPC)?.trim();
  const defaults = chain === "l1" ? PUBLIC_L1_RPCS : PUBLIC_L2_RPCS;
  const list = [...(isHttpUrl(override) ? [override] : []), ...defaults];
  return [...new Set(list)];
}

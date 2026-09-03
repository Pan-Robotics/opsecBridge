/** Display helpers. Pure; unit-tested. Formatting only, never arithmetic on amounts. */

export function shortAddress(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 2) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}

/** "6d 23h", "3h 05m", "12m", "45s", "0s". Never negative. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export const EXPLORER = {
  l1: "https://etherscan.io",
  l2: "https://optimistic.etherscan.io",
} as const;

export function explorerTx(chain: keyof typeof EXPLORER, hash: string): string {
  return `${EXPLORER[chain]}/tx/${hash}`;
}

export function explorerAddress(chain: keyof typeof EXPLORER, address: string): string {
  return `${EXPLORER[chain]}/address/${address}`;
}

/** Group thousands in the integer part of a decimal string; leaves the fraction alone. */
export function groupThousands(decimal: string): string {
  const [int = "", frac] = decimal.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac !== undefined ? `${grouped}.${frac}` : grouped;
}

/** Token amount for display: base units -> decimal string, trimmed to maxFrac, thousands grouped. */
export function formatAmount(v: bigint, decimals: number, maxFrac = 4): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const s = abs.toString().padStart(decimals + 1, "0");
  const int = decimals === 0 ? s : s.slice(0, s.length - decimals);
  let frac = decimals === 0 ? "" : s.slice(s.length - decimals);
  frac = frac.slice(0, maxFrac).replace(/0+$/, "");
  const out = frac ? `${groupThousands(int)}.${frac}` : groupThousands(int);
  return neg ? `-${out}` : out;
}

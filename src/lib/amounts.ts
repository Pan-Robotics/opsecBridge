import { parseUnits, formatUnits } from "viem";

export function toBaseUnits(input: string, decimals: number): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new Error(`Invalid amount: "${input}"`);
  const frac = trimmed.split(".")[1];
  if (frac && frac.length > decimals)
    throw new Error(`Too much precision: token has ${decimals} decimals.`);
  return parseUnits(trimmed, decimals);
}

export function fromBaseUnits(v: bigint, decimals: number): string {
  return formatUnits(v, decimals);
}

export interface AmountCheck {
  ok: boolean;
  reason?: string;
}

/** amount vs the holder's L2 balance and the L1 bridge escrow. */
export function validateAmount(
  amount: bigint,
  walletBalance: bigint,
  l1Escrow: bigint,
): AmountCheck {
  if (amount <= 0n) return { ok: false, reason: "Amount must be positive." };
  if (amount > walletBalance)
    return { ok: false, reason: "Amount exceeds wallet balance on OP Mainnet." };
  if (amount > l1Escrow)
    return {
      ok: false,
      reason:
        "Amount exceeds the L1 bridge escrow for this token. A withdrawal this size could not be finalized.",
    };
  return { ok: true };
}

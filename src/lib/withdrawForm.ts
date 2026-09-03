/**
 * Withdraw screen form validation. Pure; unit-tested. The UI renders the
 * errors and enables submit only when ok is true.
 */
import { type Address, getAddress, isAddress } from "viem";
import { toBaseUnits, validateAmount } from "./amounts.js";

export interface WithdrawFormInput {
  amount: string;
  recipient: string;
  /** User ticked "recipient is immutable, I control it on Ethereum". */
  confirmedRecipient: boolean;
  decimals: number;
  /** Undefined until the wallet balance has loaded. */
  walletBalance: bigint | undefined;
  l1Escrow: bigint;
  /** Connected wallet address, if any. */
  connected: Address | undefined;
}

export type WithdrawFormField = "wallet" | "amount" | "recipient" | "confirm";

export interface WithdrawFormResult {
  ok: boolean;
  amountBase?: bigint;
  recipient?: Address;
  errors: Partial<Record<WithdrawFormField, string>>;
  warnings: string[];
}

export function validateWithdrawForm(i: WithdrawFormInput): WithdrawFormResult {
  const errors: WithdrawFormResult["errors"] = {};
  const warnings: string[] = [];
  let amountBase: bigint | undefined;
  let recipient: Address | undefined;

  if (!i.connected) errors.wallet = "Connect a wallet holding the token on OP Mainnet.";

  const amountStr = i.amount.trim();
  if (!amountStr) errors.amount = "Enter an amount.";
  else {
    try {
      amountBase = toBaseUnits(amountStr, i.decimals);
      if (i.walletBalance === undefined) errors.amount = "Loading wallet balance.";
      else {
        const check = validateAmount(amountBase, i.walletBalance, i.l1Escrow);
        if (!check.ok) errors.amount = check.reason ?? "Invalid amount.";
      }
    } catch (e) {
      errors.amount = e instanceof Error ? e.message : "Invalid amount.";
    }
  }

  const rec = i.recipient.trim();
  if (!rec) errors.recipient = "Enter the Ethereum address that will receive the tokens.";
  else if (!isAddress(rec)) errors.recipient = "Not a valid Ethereum address.";
  else {
    recipient = getAddress(rec);
    if (recipient === "0x0000000000000000000000000000000000000000") errors.recipient = "Recipient cannot be the zero address.";
    else if (i.connected && recipient !== getAddress(i.connected))
      warnings.push("Recipient differs from the connected wallet. Tokens will be released only to this address on Ethereum.");
  }

  if (!i.confirmedRecipient) errors.confirm = "Confirm that you control the recipient address on Ethereum.";

  const ok = Object.keys(errors).length === 0 && amountBase !== undefined && recipient !== undefined;
  return ok ? { ok, amountBase, recipient, errors, warnings } : { ok: false, errors, warnings };
}

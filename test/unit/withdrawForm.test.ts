import { describe, it, expect } from "vitest";
import { validateWithdrawForm, type WithdrawFormInput } from "../../src/lib/withdrawForm.js";

const ME = "0x8645815DB6fdfdD412AE44A493037fc611E81B4a" as const;
const OTHER = "0x89e51fA8CA5D66cd220bAed62ED01e8951aa7c40" as const;
const base: WithdrawFormInput = {
  amount: "1",
  recipient: ME,
  confirmedRecipient: true,
  decimals: 18,
  walletBalance: 10n ** 19n,
  l1Escrow: 10n ** 22n,
  connected: ME,
};

describe("validateWithdrawForm", () => {
  it("accepts a complete, covered form", () => {
    const r = validateWithdrawForm(base);
    expect(r.ok).toBe(true);
    expect(r.amountBase).toBe(10n ** 18n);
    expect(r.recipient).toBe(ME);
    expect(r.errors).toEqual({});
    expect(r.warnings).toEqual([]);
  });
  it("requires a connected wallet", () => {
    const r = validateWithdrawForm({ ...base, connected: undefined });
    expect(r.ok).toBe(false);
    expect(r.errors.wallet).toMatch(/connect/i);
  });
  it("validates amount against balance and escrow", () => {
    expect(validateWithdrawForm({ ...base, amount: "" }).errors.amount).toMatch(/enter/i);
    expect(validateWithdrawForm({ ...base, amount: "abc" }).errors.amount).toMatch(/invalid/i);
    expect(validateWithdrawForm({ ...base, amount: "1.1234567", decimals: 6 }).errors.amount).toMatch(/precision/i);
    expect(validateWithdrawForm({ ...base, amount: "100" }).errors.amount).toMatch(/balance/i);
    expect(validateWithdrawForm({ ...base, amount: "5", l1Escrow: 10n ** 18n }).errors.amount).toMatch(/escrow/i);
    expect(validateWithdrawForm({ ...base, walletBalance: undefined }).errors.amount).toMatch(/loading/i);
  });
  it("validates the recipient and checksums it", () => {
    expect(validateWithdrawForm({ ...base, recipient: "" }).errors.recipient).toMatch(/enter/i);
    expect(validateWithdrawForm({ ...base, recipient: "0x12" }).errors.recipient).toMatch(/valid/i);
    expect(validateWithdrawForm({ ...base, recipient: "0x0000000000000000000000000000000000000000" }).errors.recipient).toMatch(/zero/i);
    expect(validateWithdrawForm({ ...base, recipient: ME.toLowerCase() }).recipient).toBe(ME);
  });
  it("warns, but allows, a recipient that is not the connected wallet", () => {
    const r = validateWithdrawForm({ ...base, recipient: OTHER });
    expect(r.ok).toBe(true);
    expect(r.warnings[0]).toMatch(/differs from the connected wallet/i);
  });
  it("requires the immutable-recipient confirmation", () => {
    const r = validateWithdrawForm({ ...base, confirmedRecipient: false });
    expect(r.ok).toBe(false);
    expect(r.errors.confirm).toMatch(/control the recipient/i);
  });
});

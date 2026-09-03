import { describe, it, expect } from "vitest";
import { classifyError } from "../../src/lib/errors.js";
import { UnbridgeableTokenError } from "../../src/lib/resolver.js";
import { NotAWithdrawalError, NotProvenError } from "../../src/lib/withdrawals.js";

class Named extends Error {
  constructor(name: string, message = name, public code?: number, cause?: unknown) {
    super(message, cause ? { cause } : undefined);
    this.name = name;
  }
}

describe("classifyError", () => {
  it("maps lib typed errors", () => {
    expect(classifyError(new UnbridgeableTokenError("No contract at this address on OP Mainnet.")))
      .toMatchObject({ kind: "unbridgeable", retryable: false, message: /No contract/ });
    expect(classifyError(new NotAWithdrawalError("x")).kind).toBe("not-a-withdrawal");
    expect(classifyError(new NotProvenError("x")).kind).toBe("not-proven");
  });
  it("detects wallet rejection by name, code, or text, including nested causes", () => {
    expect(classifyError(new Named("UserRejectedRequestError")).kind).toBe("user-rejected");
    expect(classifyError(new Named("ProviderRpcError", "boom", 4001)).kind).toBe("user-rejected");
    expect(classifyError(new Named("ContractFunctionExecutionError", "wrap", undefined, new Named("UserRejectedRequestError"))).kind).toBe("user-rejected");
    expect(classifyError(new Error("MetaMask Tx Signature: User denied transaction signature.")).kind).toBe("user-rejected");
  });
  it("detects wrong chain, insufficient funds and RPC trouble", () => {
    expect(classifyError(new Named("ChainMismatchError")).kind).toBe("wrong-chain");
    expect(classifyError(new Named("InsufficientFundsError")).kind).toBe("insufficient-funds");
    expect(classifyError(new Named("HttpRequestError", "HTTP request failed. Status: 503"))).toMatchObject({ kind: "rpc", retryable: true });
    expect(classifyError(new Error("fetch failed")).kind).toBe("rpc");
  });
  it("falls back to unknown with the first line of the message", () => {
    const u = classifyError(new Error("weird\nstack line"));
    expect(u.kind).toBe("unknown");
    expect(u.message).toBe("weird");
    expect(classifyError("plain string").message).toBe("plain string");
  });
});

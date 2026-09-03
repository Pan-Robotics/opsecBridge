/**
 * Error taxonomy -> user copy. Pure; unit-tested.
 * Lib throws typed errors; viem throws named errors; wallets reject.
 * The UI renders `title` + `message` and offers retry when `retryable`.
 */
import { UnbridgeableTokenError } from "./resolver.js";
import { NotAWithdrawalError, NotProvenError, NotReadyError } from "./withdrawals.js";

export type ErrorKind =
  | "unbridgeable"
  | "not-a-withdrawal"
  | "not-proven"
  | "not-ready"
  | "user-rejected"
  | "wrong-chain"
  | "insufficient-funds"
  | "rpc"
  | "unknown";

export interface UserError {
  kind: ErrorKind;
  title: string;
  message: string;
  retryable: boolean;
}

function chain(e: unknown): unknown[] {
  const out: unknown[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    out.push(cur);
    cur = (cur as { cause?: unknown }).cause;
  }
  return out;
}

function nameOf(e: unknown): string {
  return e && typeof e === "object" && "name" in e && typeof e.name === "string" ? e.name : "";
}

function messageOf(e: unknown): string {
  if (e && typeof e === "object") {
    const short = (e as { shortMessage?: unknown }).shortMessage;
    if (typeof short === "string" && short) return short;
    const msg = (e as { message?: unknown }).message;
    if (typeof msg === "string" && msg) return msg.split("\n")[0] ?? msg;
  }
  return typeof e === "string" ? e : "Unexpected error.";
}

export function classifyError(e: unknown): UserError {
  if (e instanceof UnbridgeableTokenError)
    return { kind: "unbridgeable", title: "Not bridgeable", message: e.message, retryable: false };
  if (e instanceof NotAWithdrawalError)
    return { kind: "not-a-withdrawal", title: "Not a withdrawal", message: e.message, retryable: false };
  if (e instanceof NotProvenError)
    return { kind: "not-proven", title: "Not proven yet", message: e.message, retryable: false };
  if (e instanceof NotReadyError)
    return { kind: "not-ready", title: "Not provable yet", message: e.message, retryable: true };

  const all = chain(e);
  const names = all.map(nameOf);
  const text = all.map(messageOf).join(" | ");
  const code = all.map((x) => (x as { code?: unknown })?.code).find((c) => typeof c === "number");

  if (names.includes("UserRejectedRequestError") || code === 4001 || /user (rejected|denied)/i.test(text))
    return { kind: "user-rejected", title: "Cancelled in wallet", message: "You rejected the request in your wallet. Nothing was sent.", retryable: true };
  if (names.some((n) => n === "ChainMismatchError" || n === "SwitchChainError" || n === "ChainNotConfiguredError"))
    return { kind: "wrong-chain", title: "Wrong network", message: "Switch your wallet to the required network and try again.", retryable: true };
  if (names.includes("InsufficientFundsError") || /insufficient funds/i.test(text))
    return { kind: "insufficient-funds", title: "Insufficient ETH for gas", message: "The connected wallet cannot cover gas on this network.", retryable: false };
  if (
    names.some((n) => n === "HttpRequestError" || n === "TimeoutError" || n === "RpcRequestError" || n === "LimitExceededRpcError" || n === "InternalRpcError") ||
    /fetch failed|network|timeout|timed out|429|503|rate limit|ECONNRESET|ENOTFOUND/i.test(text)
  )
    return { kind: "rpc", title: "RPC hiccup", message: "A public RPC endpoint did not answer. Retrying usually fixes it.", retryable: true };

  return { kind: "unknown", title: "Something went wrong", message: messageOf(e), retryable: true };
}

/**
 * Token route resolver.
 *
 * Given any ERC-20 address on OP Mainnet, determine whether it is
 * withdrawable through the canonical L2StandardBridge, and if so,
 * resolve and validate its L1 counterpart.
 *
 * Detection order:
 *   1. Modern IOptimismMintableERC20: remoteToken() + bridge()
 *   2. Legacy IL2StandardERC20:       l1Token() + l2Bridge()
 * Then validate:
 *   - the reported bridge is the standard bridge predeploy
 *   - the L1 address has code and is an ERC-20 (symbol/decimals readable)
 *   - decimals match across chains
 *   - L1StandardBridge escrow balance (deposits[l1][l2] semantics via
 *     ERC-20 balanceOf on the bridge) is reported for solvency display
 */

import { type Address, erc20Abi, getAddress, parseAbi } from "viem";

/**
 * Minimal structural client type. Any viem PublicClient satisfies this,
 * regardless of chain specialization (OP Stack chains extend the client
 * type in ways that break nominal PublicClient assignment).
 */
export interface ChainReader {
  getCode(args: { address: Address }): Promise<`0x${string}` | undefined>;
  readContract(args: {
    address: Address;
    abi: any;
    functionName: string;
    args?: readonly unknown[];
  }): Promise<any>;
}

export const L2_STANDARD_BRIDGE: Address =
  "0x4200000000000000000000000000000000000010";
export const L1_STANDARD_BRIDGE: Address =
  "0x99C9fc46f92E8a1c0deC1b1747d010903E884bE1"; // OP Mainnet

const legacyAbi = parseAbi([
  "function l1Token() view returns (address)",
  "function l2Bridge() view returns (address)",
]);

const modernAbi = parseAbi([
  "function remoteToken() view returns (address)",
  "function bridge() view returns (address)",
]);

export type TokenKind = "modern" | "legacy";

export interface ResolvedRoute {
  kind: TokenKind;
  l2Token: Address;
  l1Token: Address;
  l2Bridge: Address;
  symbol: string;
  name: string;
  decimals: number;
  l1Symbol: string;
  l1Decimals: number;
  /** ARROW held in L1 bridge escrow; max instantly-solvent withdrawal. */
  l1EscrowBalance: bigint;
  warnings: string[];
}

export class UnbridgeableTokenError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "UnbridgeableTokenError";
  }
}

async function tryRead<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

export async function resolveRoute(
  l2Client: ChainReader,
  l1Client: ChainReader,
  l2TokenRaw: Address,
): Promise<ResolvedRoute> {
  const l2Token = getAddress(l2TokenRaw);
  const warnings: string[] = [];

  const code = await l2Client.getCode({ address: l2Token });
  if (!code || code === "0x")
    throw new UnbridgeableTokenError("No contract at this address on OP Mainnet.");

  // 1. Detect interface shape.
  let kind: TokenKind;
  let l1Token: Address | null;
  let l2Bridge: Address | null;

  const remote = await tryRead(
    l2Client.readContract({ address: l2Token, abi: modernAbi, functionName: "remoteToken" }),
  );
  if (remote) {
    kind = "modern";
    l1Token = getAddress(remote);
    const b = await tryRead(
      l2Client.readContract({ address: l2Token, abi: modernAbi, functionName: "bridge" }),
    );
    l2Bridge = b ? getAddress(b) : null;
  } else {
    const legacy = await tryRead(
      l2Client.readContract({ address: l2Token, abi: legacyAbi, functionName: "l1Token" }),
    );
    if (!legacy)
      throw new UnbridgeableTokenError(
        "Token exposes neither remoteToken() (modern) nor l1Token() (legacy). " +
          "It was not created for the canonical bridge and cannot be withdrawn through it.",
      );
    kind = "legacy";
    l1Token = getAddress(legacy);
    const b = await tryRead(
      l2Client.readContract({ address: l2Token, abi: legacyAbi, functionName: "l2Bridge" }),
    );
    l2Bridge = b ? getAddress(b) : null;
  }

  // 2. Bridge authority check.
  if (!l2Bridge) {
    warnings.push("Token does not report its bridge; assuming standard bridge.");
    l2Bridge = L2_STANDARD_BRIDGE;
  } else if (l2Bridge !== L2_STANDARD_BRIDGE) {
    throw new UnbridgeableTokenError(
      `Token is bridged by ${l2Bridge}, not the standard bridge. ` +
        "Withdraw through its custom bridge instead.",
    );
  }

  // 3. L2 metadata.
  const [symbol, name, decimals] = await Promise.all([
    l2Client.readContract({ address: l2Token, abi: erc20Abi, functionName: "symbol" }),
    l2Client.readContract({ address: l2Token, abi: erc20Abi, functionName: "name" }),
    l2Client.readContract({ address: l2Token, abi: erc20Abi, functionName: "decimals" }),
  ]);

  // 4. L1 validation.
  const l1Code = await l1Client.getCode({ address: l1Token });
  if (!l1Code || l1Code === "0x")
    throw new UnbridgeableTokenError(
      `Reported L1 counterpart ${l1Token} has no code on Ethereum. Withdrawal would strand funds.`,
    );

  const l1Symbol = await tryRead(
    l1Client.readContract({ address: l1Token, abi: erc20Abi, functionName: "symbol" }),
  );
  const l1Decimals = await tryRead(
    l1Client.readContract({ address: l1Token, abi: erc20Abi, functionName: "decimals" }),
  );
  if (l1Symbol === null || l1Decimals === null)
    throw new UnbridgeableTokenError("L1 counterpart is not a readable ERC-20.");
  if (l1Decimals !== decimals)
    throw new UnbridgeableTokenError(
      `Decimals mismatch: L2 ${decimals} vs L1 ${l1Decimals}. Unsafe to bridge.`,
    );
  if (l1Symbol !== symbol)
    warnings.push(`Symbol differs across chains: L2 "${symbol}" vs L1 "${l1Symbol}".`);

  // 5. Escrow solvency.
  const l1EscrowBalance = await l1Client.readContract({
    address: l1Token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [L1_STANDARD_BRIDGE],
  });

  return {
    kind,
    l2Token,
    l1Token,
    l2Bridge,
    symbol,
    name,
    decimals,
    l1Symbol,
    l1Decimals,
    l1EscrowBalance,
    warnings,
  };
}

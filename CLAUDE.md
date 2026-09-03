# bridge.cryptoopsec.com

Standalone web app for withdrawing **legacy OP Mainnet tokens** (pre-Bedrock L2StandardERC20, factory-deployed 2021-22) to Ethereum L1 through the canonical bridge. These tokens have a fully functional on-chain route but are invisible to Superbridge/Brid.gg because they expose `l1Token()` instead of `remoteToken()` and are absent from the Superchain token list.

Reference case: ARROW (L2 0x78b3C724A2F663D11373C4a1978689271895256f -> L1 0x736609D310B5F925531B5ad895925CB0586F6241).

## Non-negotiables

- **No backend.** Static frontend + public RPCs + wallet. All withdrawal state lives on-chain.
- **No custody, no contracts of our own.** We only call the L2StandardBridge (0x4200...0010) and OptimismPortal via viem's OP Stack actions.
- **Core logic lives in `src/lib/` and is framework-free.** UI imports lib, never the reverse. Every lib function is testable without a browser.
- **Never fabricate chain constants.** Bridge/portal addresses come from `viem/chains` (`optimism.contracts`) or the constants in `src/lib/resolver.ts`. If unsure, read from the fork.
- **Safety rails are product features**: L1-code-exists check, decimals match, escrow solvency, immutable-recipient warning. Do not strip them to simplify UI.
- **Scope excluded (do not build):** fast exits/liquidity, deposits L1->L2, chains other than OP Mainnet, fee-on-transfer tokens.

## Commands

```
npm run typecheck      # tsc, strict
npm run test:unit      # pure logic, no network, must always pass
npm run test:fork      # ground truth vs real chain state; requires forks (below)
npm run dev            # vite dev server (after Phase 4 scaffolds UI)
npm run build          # production bundle
```

Fork setup (needs foundry installed; get RPC URLs from env or use public):
```
./scripts/forks.sh     # starts anvil L1 fork :8545 and OP fork :9545
```

## Feedback loop (mandatory)

Work phase by phase per BUILD_PLAN.md. A phase is done only when its acceptance gate passes. After every meaningful change:

1. `npm run typecheck`
2. `npm run test:unit`
3. If the change touches chain logic: `npm run test:fork`

Write the failing test FIRST when adding lib behavior. Fork tests against ARROW and USDC.e are the ground truth; if a fork test contradicts an assumption in code comments, trust the fork test and update the comment.

## Style

- TypeScript strict everywhere. No `any` in exported signatures (internal casts acceptable at viem type boundaries, see ChainReader pattern in resolver.ts).
- bigint for all token amounts. Never float. Display formatting only at the UI edge via `fromBaseUnits`.
- Errors: throw typed errors (`UnbridgeableTokenError` pattern) from lib; UI maps them to user-facing copy.
- Tailwind for styling. Dark theme, terminal-adjacent aesthetic consistent with dyor.cryptoopsec.com.
- No em dashes in any user-facing copy or docs. Use colons, commas, parentheses.

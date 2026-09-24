# Build plan: bridge.cryptoopsec.com

Phased, test-gated. Do not start a phase until the previous phase's gate is green. Phases 0-1 are already complete in this scaffold; verify them before proceeding.

---

## Phase 0: Environment (DONE, verify)

Deliverables: repo skeleton, vitest two-tier config (unit / fork), tsconfig strict, scripts/forks.sh.

**Gate:**
- `npm run typecheck` exits 0
- `npm run test:unit` passes (9 tests)
- `./scripts/forks.sh` brings up both anvil forks; `cast block-number --rpc-url http://127.0.0.1:8545` and `:9545` both respond

## Phase 1: Token resolver (DONE, verify against forks)

Deliverables: `src/lib/resolver.ts` (implemented), `test/fork/resolver.fork.test.ts` (spec).

**Gate:** `npm run test:fork` passes all resolver cases:
- ARROW resolves as legacy, correct L1 pair, escrow >= 10k
- USDC.e resolves as legacy, 6 decimals both sides
- No-code address rejected; native OP token rejected with "neither remoteToken" message

If any fail, fix resolver.ts, never the fixtures.

## Phase 2: Withdrawal lifecycle library

Deliverables: `src/lib/withdrawals.ts` exporting:

- `buildWithdrawTx(route, to, amount)` -> viem call params for `withdrawTo(l2Token, to, amount, 200000, 0x)` on the L2StandardBridge
- `getStatus(l1Client, l2Client, l2TxHash)` -> wraps viem op-stack `getWithdrawalStatus` + `getTimeToProve`/`getTimeToFinalize` into one `{ stage, secondsRemaining?, withdrawal }` object
- `prove(l1Wallet, l1Public, l2Public, l2TxHash)` and `finalize(l1Wallet, l1Public, l2TxHash)` using `waitToProve`/`buildProveWithdrawal`/`proveWithdrawal`/`finalizeWithdrawal`
- `findWithdrawals(l2Client, account, fromBlock?)` -> scans L2StandardBridge `WithdrawalInitiated`/`ERC20BridgeInitiated` logs for an address, returns tx hashes + token + amount (bounded block ranges, chunked getLogs)

Port the proven logic from `scripts/withdraw-finish.ts` (reference implementation, already validated against viem 2.56 API).

**Tests to write first** (`test/fork/withdrawals.fork.test.ts`):
1. On the OP fork, impersonate a real ARROW holder (`anvil_impersonateAccount`), execute `buildWithdrawTx` output via `sendUnsignedTransaction`, assert: tx succeeds, holder balance decreases by amount, `WithdrawalInitiated` log emitted with correct l1Token/l2Token/to/amount.
2. `findWithdrawals` on a historical block range returns at least one known real withdrawal (pin a fixture from Etherscan for a busy token like USDC.e and assert it is found).
3. `getStatus` on a historical FINALIZED withdrawal tx hash returns stage "finalized". (Pick any old finalized withdrawal from the portal's events; pin it as a fixture.)
4. Unit tier: stage mapping logic (given mocked statuses, correct `{stage, secondsRemaining}` shape).

Prove/finalize cannot be fully exercised on a static fork (requires output roots landing after the tx); status-driven tests on historical fixtures cover the integration surface. The script logic is already field-validated.

**Gate:** typecheck + unit + fork all green.

## Phase 3: Wallet plumbing

Deliverables: wagmi v2 config (`src/ui/wagmi.ts`) with injected + WalletConnect connectors, OP Mainnet + Ethereum chains, chain-switch helper (withdraw needs OP, prove/finalize need mainnet). RPC URLs from `VITE_L1_RPC`/`VITE_L2_RPC` env with public defaults.

**Tests:** unit test the chain-selection helper (pure function: given desired action + current chain, returns required chain + whether switch needed).

**Gate:** typecheck + unit green; `npm run dev` renders a connect button that connects an injected wallet (manual check).

## Phase 4: UI, three screens

Vite + React + Tailwind. Dark, dense, terminal-adjacent (match dyor.cryptoopsec.com). Screens:

1. **Resolve**: paste L2 token address -> show route card: kind badge (legacy/modern), L2/L1 addresses with explorer links, symbol/name/decimals, escrow balance, warnings. Unbridgeable -> full-width error state with the typed error message.
2. **Withdraw**: amount input (validated live via `validateAmount` against wallet balance + escrow), recipient input defaulting to connected address with an explicit "recipient is immutable after submission, must be an address you control on Ethereum" confirm checkbox, submit -> wallet tx -> success panel with tx hash + "track it" link.
3. **Track**: input tx hash OR auto-list via `findWithdrawals` for the connected wallet. Per withdrawal: status timeline (initiated -> provable -> proved -> challenge window countdown -> finalizable -> finalized), and a Prove / Finalize action button enabled per stage, executing on mainnet.

Component logic that is testable (status -> timeline step mapping, form validation states) goes through lib or pure helpers with unit tests. No business logic inside components.

**Gate:** typecheck + unit green; `npm run build` succeeds; manual dev-server walkthrough of all three screens with a fork-connected wallet (MetaMask pointed at the anvil forks, impersonated ARROW holder funded via `anvil_setBalance`).

## Phase 5: End-to-end rehearsal on forks

Scripted rehearsal, not Playwright: `scripts/e2e-fork.ts` that against the two forks (a) resolves ARROW, (b) impersonates a holder, (c) withdraws 1 ARROW, (d) asserts the log and burn, (e) runs `findWithdrawals` and locates the new withdrawal, (f) asserts `getStatus` returns "waiting-to-prove".

**Gate:** `npx tsx scripts/e2e-fork.ts` exits 0 printing each step.

## Phase 6: Production hardening

- Error taxonomy -> user copy map (RPC flake vs unbridgeable vs user rejection), retry with backoff on reads.
- Public RPC fallback rotation (two providers per chain).
- Empty/loading/skeleton states; mobile layout pass.
- Footer: "Canonical bridge only. 7-day withdrawal window. No fees, no custody, no liquidity. Open source." + GitHub link.
- README.md for the public repo: what it is, why legacy tokens are stranded, security model (client-side only, verify contract addresses yourself), local dev instructions.

**Gate:** typecheck + full test suite green; `npm run build` bundle < 800 kB gzipped (no heavy deps beyond wagmi/viem).

## Phase 7: Deploy

- Cloudflare Pages (or match whatever hosts dyor.cryptoopsec.com): connect repo, build command `npm run build`, output `dist/`.
- Env vars: `VITE_L1_RPC`, `VITE_L2_RPC` (Alchemy/Infura keys; public fallbacks remain in code).
- DNS: CNAME `bridge` -> pages deployment on the cryptoopsec.com zone.
- Smoke test on production: resolve ARROW, resolve USDC.e, reject the OP token, load Track screen for a wallet with a known historical withdrawal.

**Gate:** production URL passes the four smoke tests above.

---

## Fixture registry (single source of truth for tests)

| Fixture | Address | Why |
|---|---|---|
| ARROW L2 | 0x78b3C724A2F663D11373C4a1978689271895256f | primary legacy fixture |
| ARROW L1 | 0x736609D310B5F925531B5ad895925CB0586F6241 | expected resolution |
| USDC.e L2 | 0x7F5c764cBc14f9669B88837ca1490cCa17c31607 | high-liquidity legacy, 6 decimals |
| OP token | 0x4200000000000000000000000000000000000042 | must-reject (native, no L1 route) |
| L2StandardBridge | 0x4200000000000000000000000000000000000010 | write target |
| L1StandardBridge | 0x99C9fc46f92E8a1c0deC1b1747d010903E884bE1 | escrow holder |
| FINALIZED_WITHDRAWAL | L2 tx 0xa336d230...aa0a (block 126524755) | historical finalized USDT.e withdrawal; getStatus must say finalized |
| KNOWN_WITHDRAWAL | L2 tx 0x8bd2da72...808d (block 126531763) | findWithdrawals ground truth in a narrow window |
| ARROW_HOLDER | 0x8645815DB6fdfdD412AE44A493037fc611E81B4a | EOA impersonated on the OP fork |
| SUPER_GAME_20098 | proxy 0x786DB3BAA6A692253271BC029d42Ffec8814fF7f | real super-root game (type 9): preimage decode and per-chain root fixture |
| PROVABLE_WITHDRAWAL | L2 tx 0x4d3ec40e...80aa (block 157338225) | real post-super-root ARROW withdrawal; must never report waiting-to-prove |

Add new fixtures here with a one-line reason; tests import from `test/fixtures.ts` (create it in Phase 2 when second test file appears).

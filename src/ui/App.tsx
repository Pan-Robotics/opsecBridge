import ConnectButton from "./ConnectButton.js";
import { useRoute } from "./hooks/useRoute.js";
import type { Route } from "../lib/route.js";
import ResolveScreen from "./screens/ResolveScreen.js";
import WithdrawScreen from "./screens/WithdrawScreen.js";
import TrackScreen from "./screens/TrackScreen.js";
import { useAnalytics } from "./analytics.js";

const SITE_URL = import.meta.env.VITE_SITE_URL ?? "https://cryptoopsec.com";
const REPO_URL = import.meta.env.VITE_REPO_URL ?? "https://github.com/Crypto-OpSec/opsecBridge";

const TABS: [Route, string][] = [
  ["resolve", "1. Resolve"],
  ["withdraw", "2. Withdraw"],
  ["track", "3. Track"],
];

export default function App() {
  const { route, params, navigate } = useRoute();
  useAnalytics(route);
  const Screen = route === "withdraw" ? WithdrawScreen : route === "track" ? TrackScreen : ResolveScreen;
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-edge bg-bg">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <a href={SITE_URL} className="wordmark flex items-center gap-2 text-brand transition hover:text-brand2" title="Back to CryptoOpsec">
            <svg viewBox="0 0 64 64" className="h-7 w-7" aria-hidden="true">
              <path d="M32 5C40 10 47 12.5 55 13.5V30C55 44 45.5 53 32 59C18.5 53 9 44 9 30V13.5C17 12.5 24 10 32 5Z" fill="none" stroke="#c9a31d" strokeWidth="5" strokeLinejoin="round" />
              <path d="M32 19.5a6.5 6.5 0 0 1 3.4 12.04L37.6 44H26.4l2.2-12.46A6.5 6.5 0 0 1 32 19.5Z" fill="#c9a31d" />
            </svg>
            CryptoOpsec
          </a>
          <a href="#/resolve" className="wordmark -ml-4 text-white">Bridge</a>
          <nav className="flex flex-wrap gap-1 text-sm">
            {TABS.map(([r, label]) => (
              <button
                key={r}
                onClick={() => navigate(r, r === "withdraw" ? { token: params.token } : r === "resolve" ? { token: params.token } : {})}
                className={`rounded-lg px-3 py-1.5 transition ${route === r ? "bg-panel2 text-brand" : "text-muted hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="ml-auto">
            <ConnectButton />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Screen params={params} navigate={navigate} />
      </main>

      <footer className="mx-auto w-full max-w-5xl px-4 py-10 text-xs text-muted">
        <p>
          Canonical bridge only. 7-day withdrawal window. No fees, no custody, no liquidity.{" "}
          <a href={REPO_URL} className="text-brand hover:text-brand2" target="_blank" rel="noopener noreferrer">
            Open source
          </a>
          .
        </p>
        <p className="mt-2">
          This page talks only to public RPCs and your wallet. It never holds funds, and its cookie-free visit counts never include an address, amount or transaction. Check the bridge address
          (0x4200000000000000000000000000000000000010) and the OptimismPortal in your wallet before signing. A{" "}
          <a href={SITE_URL} className="text-brand hover:text-brand2">CryptoOpsec</a> app tool.
        </p>
      </footer>
    </div>
  );
}

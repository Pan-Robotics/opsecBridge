import ConnectButton from "./ConnectButton.js";
import { useRoute } from "./hooks/useRoute.js";
import type { Route } from "../lib/route.js";
import ResolveScreen from "./screens/ResolveScreen.js";
import WithdrawScreen from "./screens/WithdrawScreen.js";
import TrackScreen from "./screens/TrackScreen.js";
import { useAnalytics } from "./analytics.js";

const SITE_URL = import.meta.env.VITE_SITE_URL ?? "https://cryptoopsec.com";
const REPO_URL = import.meta.env.VITE_REPO_URL ?? "https://github.com/Pan-Robotics/opsecBridge";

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
      <header className="sticky top-0 z-20 border-b border-brand/20 bg-panel/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <a href={SITE_URL} className="flex items-center gap-1 text-xs text-muted transition hover:text-brand" title="Back to CryptoOpsec">
            <span aria-hidden>&larr;</span>
            <span className="font-orbitron font-bold tracking-tight text-brand">CryptoOpsec</span>
          </a>
          <span className="hidden text-edge sm:inline">/</span>
          <a href="#/resolve" className="flex items-center gap-2 font-orbitron font-bold tracking-tight text-white">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-brand to-brand2 text-[#04101b]">&#x21C4;</span>
            Bridge
          </a>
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
          Client-side only: this page talks to public RPCs and your wallet, and sends CryptoOpsec cookie-free page counts that never include an address, amount or transaction. It never holds funds and deploys no contracts. Verify the bridge address
          (0x4200000000000000000000000000000000000010) and the OptimismPortal in your wallet before signing. A{" "}
          <a href={SITE_URL} className="text-brand hover:text-brand2">CryptoOpsec</a> app tool.
        </p>
      </footer>
    </div>
  );
}

import { useEffect } from "react";
import type { Route } from "../lib/route.js";

// First-party, cookie-free usage counts for the CryptoOpsec admin panel, the same
// beacon the other CryptoOpsec apps send (accounts.cryptoopsec.com/p). Only route
// names and action counts leave the browser: never a wallet address, token
// address, amount or transaction hash. No cookie or identifier is set; browsers
// sending Global Privacy Control or Do Not Track send nothing.
const ACCOUNTS_URL = import.meta.env.VITE_ACCOUNTS_URL ?? "https://accounts.cryptoopsec.com";
const ENDPOINT = `${ACCOUNTS_URL}/p`;

function optedOut(): boolean {
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.globalPrivacyControl === true || n.doNotTrack === "1";
}

function send(payload: Record<string, unknown>) {
  if (typeof window === "undefined" || import.meta.env.MODE === "test" || optedOut()) return;
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "text/plain" }))) return;
  } catch {
    /* fall through */
  }
  fetch(ENDPOINT, { method: "POST", body, keepalive: true, credentials: "include", headers: { "Content-Type": "text/plain" } }).catch(
    () => undefined,
  );
}

/** Events: resolve (subject = token symbol), resolve_rejected, withdraw_sent, prove_sent, finalize_sent, outbound. */
export function track(name: string, subject?: string | null) {
  send({ k: "event", n: name, s: subject || undefined, p: `/${currentRoute}` });
}

let currentRoute: Route = "resolve";
let firstView = true;

/** Mount once in App: a page view per hash route ("#/withdraw" counts as /withdraw), plus outbound clicks. */
export function useAnalytics(route: Route) {
  useEffect(() => {
    currentRoute = route;
    const q = new URLSearchParams(window.location.search);
    send({
      k: "pageview",
      p: `/${route}`,
      r: firstView ? document.referrer || undefined : undefined,
      u: { source: q.get("utm_source"), medium: q.get("utm_medium"), campaign: q.get("utm_campaign") },
    });
    firstView = false;
  }, [route]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!a) return;
      try {
        const u = new URL(a.href, window.location.href);
        if ((u.protocol === "https:" || u.protocol === "http:") && u.host !== window.location.host) track("outbound", u.hostname.replace(/^www\./, ""));
      } catch {
        /* not a URL */
      }
    };
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);
}

/**
 * Mount smoke for the three screens in jsdom. No network: the viem clients are
 * replaced with stubs that answer the resolver's reads for ARROW, so the real
 * resolver, form validation and error mapping run end to end in the DOM.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ARROW_L1, ARROW_L2, L2_STANDARD_BRIDGE } from "../fixtures.js";

vi.mock("../../src/ui/clients.js", () => {
  const l2Public = {
    getCode: async () => "0x60",
    readContract: async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case "remoteToken": throw new Error("no remoteToken()");
        case "l1Token": return ARROW_L1;
        case "l2Bridge": return L2_STANDARD_BRIDGE;
        case "symbol": return "ARROW";
        case "name": return "Arrow";
        case "decimals": return 18;
        case "balanceOf": return 10n ** 22n;
        default: throw new Error(`unexpected L2 read ${functionName}`);
      }
    },
    getTransactionReceipt: async () => { throw new Error("fetch failed"); },
    getBlockNumber: async () => 1n,
  };
  const l1Public = {
    getCode: async () => "0x60",
    readContract: async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case "symbol": return "ARROW";
        case "decimals": return 18;
        case "balanceOf": return 10n ** 24n;
        default: throw new Error(`unexpected L1 read ${functionName}`);
      }
    },
  };
  return { l1Public, l2Public };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let el: HTMLDivElement | undefined;

async function mount(hash: string) {
  window.location.hash = hash;
  const { wagmiConfig } = await import("../../src/ui/wagmi.js");
  const { default: App } = await import("../../src/ui/App.js");
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>
      </WagmiProvider>,
    );
  });
  return el;
}

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  el?.remove();
  root = undefined;
  el = undefined;
});

const text = () => el?.textContent ?? "";

describe("App shell", () => {
  it("renders the nav, connect button and footer on the resolve screen", async () => {
    await mount("#/resolve");
    expect(text()).toContain("Resolve a token");
    expect(text()).toContain("Connect Injected");
    expect(text()).toContain("Canonical bridge only. 7-day withdrawal window.");
    expect(text()).toContain("ARROW (legacy)");
  });

  it("switches screens through the hash", async () => {
    await mount("#/resolve");
    const track = Array.from(el!.querySelectorAll("button")).find((b) => b.textContent === "3. Track")!;
    await act(async () => track.click());
    expect(window.location.hash).toBe("#/track");
    await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(text()).toContain("Track, prove, finalize");
    expect(text()).toContain("Connect a wallet to scan");
  });
});

describe("Resolve screen", () => {
  it("runs the real resolver against stubbed clients and shows the route card", async () => {
    await mount(`#/resolve?token=${ARROW_L2}`);
    await vi.waitFor(() => expect(text()).toContain("legacy L2StandardERC20"), { timeout: 10_000 });
    expect(text()).toContain(ARROW_L1);
    expect(text()).toContain("1,000,000 ARROW");
    expect(text()).toContain("Withdraw ARROW");
  });
});

describe("Withdraw screen", () => {
  it("asks for a token when none is given", async () => {
    await mount("#/withdraw");
    expect(text()).toContain("Resolve a token first");
  });
  it("renders the form with the immutable-recipient confirm and a disabled submit when disconnected", async () => {
    await mount(`#/withdraw?token=${ARROW_L2}`);
    await vi.waitFor(() => expect(text()).toContain("immutable after submission"), { timeout: 10_000 });
    expect(text()).toContain("Connect a wallet holding the token on OP Mainnet.");
    const submit = el!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(text()).toContain("Step 1 of 3");
  });
});

describe("Track screen", () => {
  it("mounts a withdrawal card for a tx param and maps an RPC failure to user copy", async () => {
    await mount(`#/track?tx=0x${"ab".repeat(32)}`);
    expect(text()).toContain("L2 withdrawal tx");
    await vi.waitFor(() => expect(text()).toContain("RPC hiccup"), { timeout: 15_000 });
    expect(text()).toContain("Retry");
  });
});

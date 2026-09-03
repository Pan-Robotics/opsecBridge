/**
 * wagmi config: injected + optional WalletConnect, OP Mainnet + Ethereum,
 * RPC fallback rotation from src/lib/rpc.
 * WalletConnect is enabled only when VITE_WALLETCONNECT_PROJECT_ID is set.
 */
import { createConfig, fallback, http } from "wagmi";
import { mainnet, optimism } from "wagmi/chains";
import { injected, walletConnect } from "wagmi/connectors";
import { rpcUrls } from "../lib/rpc.js";

const env = import.meta.env;
const wcProjectId = env.VITE_WALLETCONNECT_PROJECT_ID?.trim();

export const hasWalletConnect = Boolean(wcProjectId);

export const wagmiConfig = createConfig({
  chains: [optimism, mainnet],
  connectors: [
    injected(),
    ...(wcProjectId
      ? [
          walletConnect({
            projectId: wcProjectId,
            showQrModal: true,
            metadata: {
              name: "CryptoOpsec Bridge",
              description: "Withdraw legacy OP Mainnet tokens to Ethereum through the canonical bridge.",
              url: env.VITE_SITE_URL ?? "https://bridge.cryptoopsec.com",
              icons: [],
            },
          }),
        ]
      : []),
  ],
  transports: {
    [optimism.id]: fallback(rpcUrls("l2", env).map((u) => http(u, { batch: true }))),
    [mainnet.id]: fallback(rpcUrls("l1", env).map((u) => http(u, { batch: true }))),
  },
  multiInjectedProviderDiscovery: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}

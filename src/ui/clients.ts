/**
 * Read-only viem clients used by lib calls from the UI (resolve, status,
 * discovery, proof building). Same fallback rotation as the wagmi transports.
 */
import { createPublicClient, fallback, http } from "viem";
import { mainnet, optimism } from "viem/chains";
import { publicActionsL1, publicActionsL2 } from "viem/op-stack";
import { rpcUrls } from "../lib/rpc.js";

const env = import.meta.env;
const transport = (urls: string[]) =>
  fallback(urls.map((u) => http(u, { batch: true, retryCount: 2, timeout: 20_000 })), { rank: false });

export const l1Public = createPublicClient({ chain: mainnet, transport: transport(rpcUrls("l1", env)) }).extend(
  publicActionsL1(),
);
export const l2Public = createPublicClient({ chain: optimism, transport: transport(rpcUrls("l2", env)) }).extend(
  publicActionsL2(),
);

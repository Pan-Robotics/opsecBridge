import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { resolveRoute, UnbridgeableTokenError } from "../../lib/resolver.js";
import { withRetry } from "../../lib/retry.js";
import { l1Public, l2Public } from "../clients.js";
import { track } from "../analytics.js";

export function useResolve(token: Address | undefined) {
  return useQuery({
    queryKey: ["route", token],
    enabled: Boolean(token),
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      try {
        const route = await withRetry(() => resolveRoute(l2Public, l1Public, token!), {
          retries: 2,
          shouldRetry: (e) => !(e instanceof UnbridgeableTokenError),
        });
        track("resolve", route.symbol);
        return route;
      } catch (e) {
        if (e instanceof UnbridgeableTokenError) track("resolve_rejected");
        throw e;
      }
    },
  });
}

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { resolveRoute, UnbridgeableTokenError } from "../../lib/resolver.js";
import { withRetry } from "../../lib/retry.js";
import { l1Public, l2Public } from "../clients.js";

export function useResolve(token: Address | undefined) {
  return useQuery({
    queryKey: ["route", token],
    enabled: Boolean(token),
    retry: false,
    staleTime: 60_000,
    queryFn: () =>
      withRetry(() => resolveRoute(l2Public, l1Public, token!), {
        retries: 2,
        shouldRetry: (e) => !(e instanceof UnbridgeableTokenError),
      }),
  });
}

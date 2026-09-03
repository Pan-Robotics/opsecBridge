/** Hash routing: "#/withdraw?token=0x..". Pure; unit-tested. Unknown routes fall back to resolve. */
export type Route = "resolve" | "withdraw" | "track";
export interface ParsedRoute {
  route: Route;
  params: Record<string, string>;
}

const ROUTES: Route[] = ["resolve", "withdraw", "track"];

export function parseHash(hash: string): ParsedRoute {
  const clean = hash.replace(/^#\/?/, "");
  const [pathPart = "", query = ""] = clean.split("?");
  const path = pathPart.replace(/\/+$/, "");
  const route = (ROUTES as string[]).includes(path) ? (path as Route) : "resolve";
  const params: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(query)) if (v) params[k] = v;
  return { route, params };
}

export function buildHash(route: Route, params: Record<string, string | undefined> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const qs = q.toString();
  return `#/${route}${qs ? `?${qs}` : ""}`;
}

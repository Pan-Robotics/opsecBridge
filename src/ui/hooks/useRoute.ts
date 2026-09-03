import { useCallback, useEffect, useState } from "react";
import { buildHash, parseHash, type ParsedRoute, type Route } from "../../lib/route.js";

export function useRoute(): ParsedRoute & { navigate: (route: Route, params?: Record<string, string | undefined>) => void } {
  const [parsed, setParsed] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setParsed(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const navigate = useCallback((route: Route, params?: Record<string, string | undefined>) => {
    window.location.hash = buildHash(route, params);
  }, []);
  return { ...parsed, navigate };
}

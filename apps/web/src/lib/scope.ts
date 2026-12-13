import { calendarDay, resolveScope } from "@pm/core";

export const SCOPE_KEYS = ["range", "from", "to", "agent"] as const;

export function scopeQuery(params: URLSearchParams, extra?: Record<string, string | null | undefined>): string {
  const next = new URLSearchParams();
  for (const key of SCOPE_KEYS) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
  }
  const text = next.toString();
  return text ? `?${text}` : "";
}

export function withScope(path: string, params: URLSearchParams): string {
  const [pathname, search] = path.split("?");
  const next = new URLSearchParams(search ?? "");
  for (const key of SCOPE_KEYS) {
    const value = params.get(key);
    if (value && !next.has(key)) next.set(key, value);
  }
  const text = next.toString();
  return text ? `${pathname}?${text}` : (pathname ?? path);
}

export function writeRange(params: URLSearchParams, range: string, from?: string, to?: string): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (range === "all") {
    next.delete("range");
    next.delete("from");
    next.delete("to");
    return next;
  }
  if (range === "custom") {
    next.set("range", "custom");
    if (from) next.set("from", from);
    else next.delete("from");
    if (to) next.set("to", to);
    else next.delete("to");
    return next;
  }
  const scope = resolveScope({ range });
  next.set("range", range);
  if (scope.from) next.set("from", calendarDay(new Date(scope.from)));
  else next.delete("from");
  if (scope.to) next.set("to", calendarDay(new Date(Date.parse(scope.to) - 1)));
  else next.delete("to");
  return next;
}

export function writeAgent(params: URLSearchParams, agent: string): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete("page");
  if (!agent || agent === "all") next.delete("agent");
  else next.set("agent", agent);
  return next;
}

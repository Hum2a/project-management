import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { agentWriteHeaders, storedAgentKey, storedAgentToken } from "@/lib/agent-auth";
import { ApiError, apiCache, isAbortError } from "@/lib/api-cache";
import { useRefresh } from "@/lib/refresh";
import { SCOPE_KEYS } from "@/lib/scope";

export { ApiError };

export function adminHeaders(): HeadersInit {
  const headers: Record<string, string> = { "content-type": "application/json" };
  try {
    const stored = sessionStorage.getItem("pm-admin-token");
    if (stored) headers.authorization = `Bearer ${stored}`;
  } catch {
    return headers;
  }
  return headers;
}

/**
 * Agent-or-admin write headers (PRJ-617): the stored admin token when
 * present, otherwise the header-chip identity (board token, or GitHub
 * token + X-Agent). Saved views and notification rules accept either,
 * so a signed-in human never needs the ADMIN_TOKEN for them.
 */
export function agentOrAdminHeaders(): HeadersInit {
  try {
    const admin = sessionStorage.getItem("pm-admin-token");
    if (admin) return { "content-type": "application/json", authorization: `Bearer ${admin}` };
  } catch {
    // Session storage unavailable; fall through to agent auth.
  }
  const token = storedAgentToken();
  if (token) return agentWriteHeaders(token, storedAgentKey());
  return { "content-type": "application/json" };
}

/** Saved views accept an admin token or an agent board/GitHub token. */
export function savedViewHeaders(): HeadersInit {
  return agentOrAdminHeaders();
}

/**
 * Direct request helper. GETs here are one-off reads (search, polling
 * tickers) and bypass the cache on purpose; `useApi` is the cached
 * path. Successful mutations (POST/PATCH/DELETE) invalidate the cache
 * so mounted `useApi` hooks refetch and the UI updates without every
 * caller remembering to refresh. Mutations themselves are never cached.
 */
export interface ApiRequestInit extends RequestInit {
  /** Skip global cache invalidation so batched UI actions can debounce one refresh. */
  skipInvalidate?: boolean;
}

export async function api<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const { skipInvalidate, ...fetchInit } = init ?? {};
  const response = await fetch(path, fetchInit);
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error ?? response.statusText);
  const method = (fetchInit.method ?? "GET").toUpperCase();
  if (!skipInvalidate && method !== "GET" && method !== "HEAD") apiCache.invalidateAll();
  return body as T;
}

/**
 * Cached GET hook (PRJ-611): instant cached render on navigation,
 * deduped concurrent requests, background revalidation with ETag/304,
 * abort on unmount/path change, and explicit refresh (`useRefresh`)
 * forcing revalidation. `loading` is only true for a first load with
 * nothing cached; a failed revalidation keeps the stale data and sets
 * `error` alongside it.
 */
export interface UseApiOptions {
  /**
   * When the path changes, keep showing the previous response until the new
   * one arrives instead of returning null (so pages don't swap to a skeleton
   * and unmount toolbars, inputs and selections on every filter change).
   */
  keepPrevious?: boolean;
}

export function useApi<T>(path: string | null, options: UseApiOptions = {}) {
  const keepPrevious = Boolean(options.keepPrevious);
  const { nonce, track } = useRefresh();
  const [data, setData] = useState<T | null>(() =>
    path ? (apiCache.peek<T>(path)?.data ?? null) : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path != null && apiCache.peek(path) == null);
  // The nonce at mount is not a refresh request for this hook; only a
  // nonce change while mounted forces revalidation.
  const seenNonce = useRef(nonce);
  const pathRef = useRef(path);
  const dataPathRef = useRef<string | null>(path && apiCache.peek(path) ? path : null);
  pathRef.current = path;

  useEffect(() => {
    if (!path) {
      dataPathRef.current = null;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancel = false;
    const force = nonce !== seenNonce.current;
    seenNonce.current = nonce;
    const cached = apiCache.peek<T>(path);
    if (cached) {
      dataPathRef.current = path;
      setData(cached.data);
      setLoading(false);
    } else if (dataPathRef.current === path) {
      // Same path, entry invalidated by a mutation / explicit refresh:
      // keep showing the previous body while revalidating instead of
      // blanking the page (which would unmount stateful children).
      setLoading(false);
    } else if (keepPrevious && dataPathRef.current !== null) {
      // A different path: keep the last body on screen while this one loads.
      setLoading(true);
    } else {
      setData(null);
      setLoading(true);
    }
    setError(null);
    const done = track();
    const releases: (() => void)[] = [];
    const { promise, release } = apiCache.load<T>(path, { force });
    releases.push(release);
    promise
      .then((value) => {
        if (!cancel) {
          dataPathRef.current = path;
          setData(value);
          setError(null);
        }
      })
      .catch((reason: unknown) => {
        if (cancel || isAbortError(reason)) return;
        setError(reason instanceof Error ? reason.message : "Request failed");
      })
      .finally(() => {
        done();
        if (!cancel) setLoading(false);
      });
    // Cache updates from other hooks / mutation invalidation.
    const unsubscribe = apiCache.subscribe(path, (entry) => {
      if (cancel || pathRef.current !== path) return;
      if (entry) {
        dataPathRef.current = path;
        setData(entry.data as T);
        setError(null);
        setLoading(false);
      } else {
        // Invalidated by a mutation: refetch (deduped across hooks).
        const again = apiCache.load<T>(path, { force: true });
        releases.push(again.release);
        again.promise
          .then((value) => {
            if (!cancel) {
              dataPathRef.current = path;
              setData(value);
              setError(null);
            }
          })
          .catch((reason: unknown) => {
            if (cancel || isAbortError(reason)) return;
            setError(reason instanceof Error ? reason.message : "Request failed");
          });
      }
    });
    return () => {
      cancel = true;
      unsubscribe();
      for (const releaseOne of releases) releaseOne();
      done();
    };
  }, [path, nonce, track, keepPrevious]);

  return { data, error, loading };
}

export function withSource(path: string, params: URLSearchParams): string {
  const url = new URL(path, "http://local");
  const source = params.get("source");
  const scope = params.get("scope");
  if (source && source !== "all") url.searchParams.set("source", source);
  if (scope && scope !== "all") url.searchParams.set("scope", scope);
  for (const key of SCOPE_KEYS) {
    const value = params.get(key);
    if (value && !url.searchParams.has(key)) url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}`;
}

/** Same as useApi, plus the shell's source and scope filters. */
export function useSourcedApi<T>(path: string | null, options: UseApiOptions = {}) {
  const [params] = useSearchParams();
  return useApi<T>(path ? withSource(path, params) : null, options);
}

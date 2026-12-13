import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useRefresh } from "@/lib/refresh";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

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

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, body.error ?? response.statusText);
  return body as T;
}

export function useApi<T>(path: string | null) {
  const { nonce, track } = useRefresh();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(path != null);

  useEffect(() => {
    if (!path) return;
    let cancel = false;
    const done = track();
    setLoading(true);
    setError(null);
    api<T>(path)
      .then((value) => {
        if (!cancel) setData(value);
      })
      .catch((reason: unknown) => {
        if (!cancel) setError(reason instanceof Error ? reason.message : "Request failed");
      })
      .finally(() => {
        done();
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
      done();
    };
  }, [path, nonce, track]);

  return { data, error, loading };
}

export function withSource(path: string, params: URLSearchParams): string {
  const url = new URL(path, "http://local");
  const source = params.get("source");
  const scope = params.get("scope");
  if (source && source !== "all") url.searchParams.set("source", source);
  if (scope && scope !== "all") url.searchParams.set("scope", scope);
  return `${url.pathname}${url.search}`;
}

/** Same as useApi, plus the shell's source and scope filters. */
export function useSourcedApi<T>(path: string | null) {
  const [params] = useSearchParams();
  return useApi<T>(path ? withSource(path, params) : null);
}

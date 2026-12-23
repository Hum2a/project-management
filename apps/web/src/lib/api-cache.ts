/**
 * Client-side request cache for `useApi` (PRJ-611).
 *
 * In-memory, keyed by the full request path (which already carries the
 * shell's source/scope query via `withSource`; `useApi` sends no auth
 * headers, so there is no per-auth variance to key on). Behaviour:
 *
 * - Fresh entries (< `freshMs`) are served without a network request,
 *   so back/forward navigation and simultaneous mounts (Shell +
 *   SourceFilter + QuickAddTicket all asking for `/api/meta`) render
 *   instantly and share one request.
 * - Stale entries are shown immediately and revalidated in the
 *   background (stale-while-revalidate); subscribers are notified when
 *   the fresh body lands.
 * - Concurrent identical requests dedupe onto one in-flight promise.
 * - Each caller holds a subscriber token; when the last subscriber for
 *   an in-flight request releases it (unmount / path change), the
 *   request is aborted with `AbortController`. A shared request is
 *   never aborted while another subscriber still needs it.
 * - Entries remember the Worker's strong `ETag`; revalidation sends
 *   `If-None-Match` and a `304` keeps the cached body, refreshing only
 *   its timestamp.
 * - Errors are never cached. A failed revalidation keeps the stale
 *   body and surfaces the error to the caller.
 * - `invalidateAll()` (after a successful mutation, or explicit
 *   refresh via `force`) drops entries and notifies subscribers so
 *   mounted hooks refetch. Only GETs go through the cache; mutations
 *   are never cached.
 */

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    // An expired or missing session: let the session provider send the
    // person to /login. Token callers get "unauthorized" and are unaffected.
    if (status === 401 && message === "sign in required" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("pm:signed-out"));
    }
  }
}

export interface CacheEntry<T = unknown> {
  data: T;
  etag: string | null;
  updatedAt: number;
}

export type CacheListener = (entry: CacheEntry | null) => void;

interface Inflight {
  promise: Promise<unknown>;
  controller: AbortController;
  subscribers: Set<symbol>;
  generation: number;
}

export interface ApiCacheOptions {
  fetchFn?: typeof fetch;
  now?: () => number;
  /** How long an entry counts as fresh (no revalidation on mount). */
  freshMs?: number;
  /** Soft cap on cached paths; oldest entries evict first. */
  maxEntries?: number;
}

export const API_CACHE_FRESH_MS = 15_000;

export class ApiCache {
  private entries = new Map<string, CacheEntry>();
  private inflight = new Map<string, Inflight>();
  private listeners = new Map<string, Set<CacheListener>>();
  private fetchFn: typeof fetch;
  private now: () => number;
  private freshMs: number;
  private maxEntries: number;
  private generation = 0;

  constructor(options: ApiCacheOptions = {}) {
    this.fetchFn = options.fetchFn ?? ((...args) => fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.freshMs = options.freshMs ?? API_CACHE_FRESH_MS;
    this.maxEntries = options.maxEntries ?? 200;
  }

  peek<T>(path: string): CacheEntry<T> | null {
    return (this.entries.get(path) as CacheEntry<T> | undefined) ?? null;
  }

  isFresh(path: string): boolean {
    const entry = this.entries.get(path);
    return entry != null && this.now() - entry.updatedAt < this.freshMs;
  }

  subscribe(path: string, listener: CacheListener): () => void {
    const set = this.listeners.get(path) ?? new Set();
    set.add(listener);
    this.listeners.set(path, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(path);
    };
  }

  private notify(path: string) {
    const entry = this.entries.get(path) ?? null;
    for (const listener of this.listeners.get(path) ?? []) listener(entry);
  }

  /** Drop every entry (mutation success) and tell subscribers to refetch. */
  /** Drop everything without refetching (sign-out): nothing from the old session survives. */
  reset() {
    this.generation += 1;
    for (const flight of this.inflight.values()) flight.controller.abort();
    this.inflight.clear();
    this.entries.clear();
  }

  invalidateAll() {
    this.generation += 1;
    // Abort pre-mutation in-flight requests: their bodies may predate
    // the mutation, and a slow one landing after the refetch would
    // resurrect stale UI (e.g. a deleted comment reappearing).
    for (const flight of this.inflight.values()) flight.controller.abort();
    this.inflight.clear();
    const paths = [...this.entries.keys()];
    this.entries.clear();
    for (const path of paths) this.notify(path);
    // Also notify paths with listeners but no entry (e.g. errored loads).
    for (const path of this.listeners.keys()) {
      if (!paths.includes(path)) this.notify(path);
    }
  }

  /**
   * Load `path`, deduping onto any in-flight request. The returned
   * `release` must be called when the caller stops caring (unmount /
   * superseded); releasing the last subscriber aborts the request.
   * `force` revalidates even a fresh entry (explicit refresh), still
   * sending `If-None-Match` so an unchanged body answers 304.
   */
  load<T>(
    path: string,
    options: { force?: boolean } = {},
  ): { promise: Promise<T>; release: () => void } {
    const token = Symbol(path);
    const existing = this.inflight.get(path);
    if (existing && existing.generation === this.generation) {
      existing.subscribers.add(token);
      return {
        promise: existing.promise as Promise<T>,
        release: () => this.release(path, existing, token),
      };
    }
    const entry = this.entries.get(path);
    if (entry && !options.force && this.isFresh(path)) {
      return { promise: Promise.resolve(entry.data as T), release: () => undefined };
    }
    const controller = new AbortController();
    const subscribers = new Set<symbol>([token]);
    const generation = this.generation;
    const promise = this.fetchEntry(path, entry ?? null, controller.signal, generation)
      .then((data) => data as T)
      .finally(() => {
        if (this.inflight.get(path)?.controller === controller) {
          this.inflight.delete(path);
        }
      });
    const flight: Inflight = { promise, controller, subscribers, generation };
    this.inflight.set(path, flight);
    return { promise, release: () => this.release(path, flight, token) };
  }

  private release(path: string, flight: Inflight, token: symbol) {
    flight.subscribers.delete(token);
    if (flight.subscribers.size === 0) {
      flight.controller.abort();
      if (this.inflight.get(path) === flight) this.inflight.delete(path);
    }
  }

  private async fetchEntry(
    path: string,
    entry: CacheEntry | null,
    signal: AbortSignal,
    generation: number,
  ): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (entry?.etag) headers["if-none-match"] = entry.etag;
    const response = await this.fetchFn(path, { headers, signal });
    // A released request can still deliver headers (or a body). It must not
    // refresh the cache or notify a new subscriber after the abort.
    signal.throwIfAborted();
    if (response.status === 304 && entry) {
      if (generation === this.generation) {
        const refreshed: CacheEntry = { ...entry, updatedAt: this.now() };
        this.entries.delete(path);
        this.entries.set(path, refreshed);
        this.notify(path);
      }
      return entry.data;
    }
    let body: unknown;
    try {
      const text = await response.text();
      signal.throwIfAborted();
      // Preserve deliberate empty responses (including 204), but never cache
      // malformed or interrupted JSON as a successful empty object.
      body = text === "" ? {} : JSON.parse(text);
    } catch (reason) {
      signal.throwIfAborted();
      if (isAbortError(reason) || response.ok) throw reason;
      body = {}; // An error response may have a non-JSON body.
    }
    if (!response.ok) {
      const message = body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error : response.statusText;
      throw new ApiError(response.status, message);
    }
    // A mutation or session reset invalidated the cache mid-flight: this
    // response must not repopulate it.
    if (generation === this.generation) {
      const stored: CacheEntry = {
        data: body,
        etag: response.headers.get("etag"),
        updatedAt: this.now(),
      };
      this.entries.delete(path);
      this.entries.set(path, stored);
      this.evict();
      this.notify(path);
    }
    return body;
  }

  private evict() {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest == null) return;
      this.entries.delete(oldest);
    }
  }
}

/** Shared cache for the whole app (one tab, one workspace). */
export const apiCache = new ApiCache();

export function isAbortError(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "AbortError";
}

import { describe, expect, it, vi } from "vitest";
import { ApiCache, ApiError } from "./api-cache";

function jsonResponse(body: unknown, init: { status?: number; etag?: string } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...(init.etag ? { etag: init.etag } : {}),
    },
  });
}

function harness(responses: (Response | Error)[]) {
  let now = 1_000_000;
  const calls: { path: string; headers: Record<string, string>; signal: AbortSignal }[] = [];
  const queue = [...responses];
  const fetchFn = vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({
      path,
      headers: (init?.headers ?? {}) as Record<string, string>,
      signal: init?.signal as AbortSignal,
    });
    const next = queue.shift();
    if (!next) throw new Error("no queued response");
    if (next instanceof Error) throw next;
    return next;
  });
  const cache = new ApiCache({
    fetchFn: fetchFn as unknown as typeof fetch,
    now: () => now,
    freshMs: 15_000,
  });
  return { cache, calls, advance: (ms: number) => { now += ms; } };
}

describe("ApiCache (PRJ-611)", () => {
  it("serves a fresh cache hit without a second network request", async () => {
    const { cache, calls } = harness([jsonResponse({ ok: 1 }, { etag: '"a"' })]);
    await expect(cache.load("/api/meta").promise).resolves.toEqual({ ok: 1 });
    await expect(cache.load("/api/meta").promise).resolves.toEqual({ ok: 1 });
    expect(calls).toHaveLength(1);
    expect(cache.peek("/api/meta")?.etag).toBe('"a"');
  });

  it("dedupes concurrent identical requests onto one fetch", async () => {
    let resolveFetch: (response: Response) => void = () => undefined;
    const fetchFn = vi.fn(
      () => new Promise<Response>((resolve) => { resolveFetch = resolve; }),
    );
    const cache = new ApiCache({ fetchFn: fetchFn as unknown as typeof fetch });
    const a = cache.load<{ n: number }>("/api/meta");
    const b = cache.load<{ n: number }>("/api/meta");
    const c = cache.load<{ n: number }>("/api/meta");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    resolveFetch(jsonResponse({ n: 7 }));
    await expect(a.promise).resolves.toEqual({ n: 7 });
    await expect(b.promise).resolves.toEqual({ n: 7 });
    await expect(c.promise).resolves.toEqual({ n: 7 });
  });

  it("revalidates a stale entry with If-None-Match and keeps the body on 304", async () => {
    const { cache, calls, advance } = harness([
      jsonResponse({ ok: 1 }, { etag: '"a"' }),
      new Response(null, { status: 304 }),
    ]);
    await cache.load("/api/stats").promise;
    advance(20_000);
    expect(cache.isFresh("/api/stats")).toBe(false);
    // Stale body is available synchronously for SWR rendering.
    expect(cache.peek("/api/stats")?.data).toEqual({ ok: 1 });
    await expect(cache.load("/api/stats").promise).resolves.toEqual({ ok: 1 });
    expect(calls[1]?.headers["if-none-match"]).toBe('"a"');
    expect(cache.isFresh("/api/stats")).toBe(true);
  });

  it("force revalidates even a fresh entry (explicit refresh), still via ETag", async () => {
    const { cache, calls } = harness([
      jsonResponse({ ok: 1 }, { etag: '"a"' }),
      jsonResponse({ ok: 2 }, { etag: '"b"' }),
    ]);
    await cache.load("/api/stats").promise;
    await expect(cache.load("/api/stats", { force: true }).promise).resolves.toEqual({ ok: 2 });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers["if-none-match"]).toBe('"a"');
    expect(cache.peek("/api/stats")?.etag).toBe('"b"');
  });

  it("aborts when the last subscriber releases, but not while others remain", async () => {
    const signals: AbortSignal[] = [];
    const fetchFn = vi.fn((_path: string, init?: RequestInit) => {
      const signal = init?.signal as AbortSignal;
      signals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    });
    const cache = new ApiCache({ fetchFn: fetchFn as unknown as typeof fetch });
    const a = cache.load("/api/meta");
    const b = cache.load("/api/meta");
    a.release();
    expect(signals[0]?.aborted).toBe(false);
    b.release();
    expect(signals[0]?.aborted).toBe(true);
    await expect(a.promise).rejects.toMatchObject({ name: "AbortError" });
    expect(cache.peek("/api/meta")).toBeNull();
  });

  it("does not cache an aborted JSON body during an immediate remount", async () => {
    const path = "/api/content/analytics?days=90";
    let body: ReadableStreamDefaultController<Uint8Array> | undefined;
    let resolveFresh: (response: Response) => void = () => undefined;
    const interrupted = new Response(new ReadableStream<Uint8Array>({
      start(controller) { body = controller; },
    }), { headers: { "content-type": "application/json" } });
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(interrupted)
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveFresh = resolve; }));
    const cache = new ApiCache({ fetchFn: fetchFn as unknown as typeof fetch });
    const old = cache.load(path);
    const oldResult = expect(old.promise).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(interrupted.bodyUsed).toBe(true));

    old.release(); // The desktop shell unmounts while the response body is being read.
    const notify = vi.fn();
    cache.subscribe(path, notify);
    const fresh = cache.load(path); // The mobile shell immediately mounts the same page.
    body!.error(new DOMException("aborted", "AbortError"));
    await oldResult;
    expect(cache.peek(path)).toBeNull();
    expect(notify).not.toHaveBeenCalled();

    const valid = { totals: { views: 2 } };
    resolveFresh(jsonResponse(valid));
    await expect(fresh.promise).resolves.toEqual(valid);
    expect(cache.peek(path)?.data).toEqual(valid);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("cannot overwrite a replacement response with a late decoded body from a released request", async () => {
    const path = "/api/content/analytics?days=90";
    let body: ReadableStreamDefaultController<Uint8Array> | undefined;
    const interrupted = new Response(new ReadableStream<Uint8Array>({
      start(controller) { body = controller; },
    }), { headers: { "content-type": "application/json" } });
    const valid = { totals: { views: 2 } };
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(interrupted)
      .mockResolvedValueOnce(jsonResponse(valid));
    const cache = new ApiCache({ fetchFn: fetchFn as unknown as typeof fetch });
    const old = cache.load(path);
    const oldResult = expect(old.promise).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(interrupted.bodyUsed).toBe(true));
    old.release();
    await expect(cache.load(path).promise).resolves.toEqual(valid);
    // A transport can finish despite the abort.
    body!.enqueue(new TextEncoder().encode(JSON.stringify({ totals: { views: 1 } })));
    body!.close();
    await oldResult;
    expect(cache.peek(path)?.data).toEqual(valid);
  });

  it("rejects malformed successful JSON instead of caching an empty object", async () => {
    const path = "/api/content/analytics";
    const { cache } = harness([new Response("{", { status: 200 })]);
    await expect(cache.load(path).promise).rejects.toBeInstanceOf(SyntaxError);
    expect(cache.peek(path)).toBeNull();
  });

  it("keeps intentional no-content and explicitly empty responses compatible", async () => {
    const { cache } = harness([
      new Response(null, { status: 204 }),
      new Response("", { status: 200 }),
    ]);
    await expect(cache.load("/api/no-content").promise).resolves.toEqual({});
    await expect(cache.load("/api/empty").promise).resolves.toEqual({});
  });

  it("does not cache errors, and a failed revalidation keeps the stale body", async () => {
    const { cache, advance } = harness([
      jsonResponse({ error: "boom" }, { status: 500 }),
      jsonResponse({ ok: 1 }, { etag: '"a"' }),
      jsonResponse({ error: "still down" }, { status: 503 }),
    ]);
    await expect(cache.load("/api/meta").promise).rejects.toBeInstanceOf(ApiError);
    expect(cache.peek("/api/meta")).toBeNull();
    await expect(cache.load("/api/meta").promise).resolves.toEqual({ ok: 1 });
    advance(20_000);
    await expect(cache.load("/api/meta").promise).rejects.toMatchObject({ status: 503 });
    expect(cache.peek("/api/meta")?.data).toEqual({ ok: 1 });
  });

  it("invalidateAll drops entries and notifies subscribers to refetch", async () => {
    const { cache, calls } = harness([
      jsonResponse({ ok: 1 }, { etag: '"a"' }),
      jsonResponse({ ok: 2 }, { etag: '"b"' }),
    ]);
    await cache.load("/api/board?limit=8").promise;
    const seen: unknown[] = [];
    cache.subscribe("/api/board?limit=8", (entry) => {
      seen.push(entry?.data ?? null);
      if (entry == null) void cache.load("/api/board?limit=8", { force: true }).promise;
    });
    cache.invalidateAll();
    expect(cache.peek("/api/board?limit=8")).toBeNull();
    await vi.waitFor(() => expect(cache.peek("/api/board?limit=8")?.data).toEqual({ ok: 2 }));
    expect(seen).toEqual([null, { ok: 2 }]);
    expect(calls).toHaveLength(2);
    // No ETag is sent after invalidation (entry was dropped).
    expect(calls[1]?.headers["if-none-match"]).toBeUndefined();
  });

  it("aborts pre-mutation in-flight requests on invalidateAll", async () => {
    const signals: AbortSignal[] = [];
    let resolveFetch: (response: Response) => void = () => undefined;
    const fetchFn = vi.fn((_path: string, init?: RequestInit) => {
      signals.push(init?.signal as AbortSignal);
      return new Promise<Response>((resolve) => { resolveFetch = resolve; });
    });
    const cache = new ApiCache({ fetchFn: fetchFn as unknown as typeof fetch });
    const stale = cache.load("/api/tickets/PRJ-1");
    cache.invalidateAll();
    expect(signals[0]?.aborted).toBe(true);
    const fresh = cache.load<{ ok: number }>("/api/tickets/PRJ-1", { force: true });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    resolveFetch(jsonResponse({ ok: 2 }));
    await expect(fresh.promise).resolves.toEqual({ ok: 2 });
    void stale.promise.catch(() => undefined);
  });

  it("keys entries by full path including scope query", async () => {
    const { cache, calls } = harness([jsonResponse({ a: 1 }), jsonResponse({ a: 2 })]);
    await cache.load("/api/issues?source=linear").promise;
    await cache.load("/api/issues?source=github").promise;
    await cache.load("/api/issues?source=linear").promise;
    expect(calls.map((call) => call.path)).toEqual([
      "/api/issues?source=linear",
      "/api/issues?source=github",
    ]);
  });
});

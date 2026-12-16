import { afterEach, expect, it, vi } from "vitest";
import worker from "../src/index.ts";
import { readTraffic } from "../src/traffic.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";

const env = { LOG_READ_TOKEN: "reader", ADMIN_TOKEN: "administrator" } as Env;
const request = (path: string, init?: RequestInit) => new Request("https://example.test" + path, init);
afterEach(() => {
  vi.restoreAllMocks();
});

it("logs exactly one sanitized event even for early exits and unmatched routes", async () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  for (const [path, method, status, route] of [
    ["/api", "GET", 200, "/api"],
    ["/api/v2/accounts/secret/spaces/secret/records", "GET", 503, "/api/v2/accounts/{company}/spaces/{space}/records"],
    ["/api/tickets/secret", "OPTIONS", 204, "/api/tickets/:key"],
    ["/api/secret", "GET", 404, "/api/*"],
    ["/api/logs", "GET", 401, "/api/logs"],
    ["/api/health", "HEAD", 200, "/api/health"],
  ] as const) {
    log.mockClear();
    const res = await worker.fetch(
      request(path + "?q=secret", {
        method,
        headers: { authorization: "Bearer secret", cookie: "secret", "x-agent": "secret", "user-agent": "curl/secret" },
      }),
      env,
    );
    expect(res.status).toBe(status);
    expect(log).toHaveBeenCalledTimes(1);
    const raw = String(log.mock.calls[0]![0]);
    expect(raw).not.toContain("secret");
    expect(JSON.parse(raw)).toMatchObject({
      route,
      method,
      status,
      client: "curl",
      id: res.headers.get("x-request-id"),
    });
  }
});

it("restricts logs to a dedicated credential and never caches results", async () => {
  for (const [token, status] of [
    ["administrator", 401],
    ["reader", 503],
  ] as const) {
    const res = await worker.fetch(request("/api/logs", { headers: { authorization: "Bearer " + token } }), env);
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toContain("no-store");
  }
  expect(
    (await worker.fetch(request("/api/whoami", { headers: { authorization: "Bearer reader" } }), env)).status,
  ).toBe(401);
});

it("retries the same event in waitUntil without breaking the original response", async () => {
  const insert = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce([]);
  vi.spyOn(database, "getSql").mockReturnValue(insert as unknown as database.Sql);
  const waitUntil = vi.fn();
  const res = await worker.fetch(request("/api/health"), { ...env, LOG_DATABASE_URL: "test" }, { waitUntil } as never);
  expect(res.status).toBe(200);
  await waitUntil.mock.calls[0]![0];
  expect(insert).toHaveBeenCalledTimes(2);
  for (const call of insert.mock.calls) expect(call[1]).toBe(res.headers.get("x-request-id"));
});

it("rejects malformed filters before issuing SQL and binds cursor and route values", async () => {
  const query = vi.fn().mockResolvedValue([
    { at_ms: 123, id: "abc" },
    { at_ms: 122, id: "def" },
  ]);
  const sql = { query } as unknown as database.Sql;
  for (const bad of ["from=0", "limit=201", "cursor=oops", "id=x", "status=foo", "minMs=-1", "view=bad"]) {
    expect(await readTraffic(sql, new URLSearchParams(bad))).toHaveProperty("error");
  }
  expect(query).not.toHaveBeenCalled();
  const cursor = "123," + crypto.randomUUID();
  const result = await readTraffic(sql, new URLSearchParams({ route: "secret", limit: "1", view: "logs", cursor }));
  expect(result).toMatchObject({ nextCursor: "123,abc", items: [{ id: "abc" }] });
  expect(query.mock.calls[0]![0]).not.toContain("secret");
  expect(query.mock.calls[0]![1]).toEqual(expect.arrayContaining(["secret", ...cursor.split(",")]));
});

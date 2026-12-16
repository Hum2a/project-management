import { describe, expect, it } from "vitest";
import { ANALYTICS_METRICS } from "@pm/core";
import worker from "../src/index.ts";

// No database: these checks run before any query.
async function call(path: string, init: RequestInit = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, { ADMIN_TOKEN: "test-admin", ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
}

describe("agent parity endpoints", () => {
  it("no longer lets anonymous callers mark notifications read", async () => {
    const response = await call("/api/notifications/read", {
      method: "POST",
      body: "{}",
      headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.40" },
    });
    expect(response.status).toBe(401);
  });

  it("requires agent or admin auth to change preferences and favourites", async () => {
    const headers = { "content-type": "application/json", "cf-connecting-ip": "198.51.100.41" };
    expect((await call("/api/preferences", { method: "PATCH", body: '{"density":"compact"}', headers })).status).toBe(401);
    expect((await call("/api/projects/p1/favourite", { method: "POST", body: "{}", headers })).status).toBe(401);
    expect((await call("/api/projects/p1/favourite", { method: "DELETE", body: "{}", headers })).status).toBe(401);
  });

  it("lists the computed analytics metrics without a database", async () => {
    const response = await call("/api/analytics");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { metrics: string[] };
    expect(body.metrics).toEqual([...ANALYTICS_METRICS]);
  });

  it("rejects bad desk inbox filters before reading", async () => {
    const response = await call("/api/desk?agent=humza&channel=telepathy");
    expect(response.status).toBe(400);
  });
});

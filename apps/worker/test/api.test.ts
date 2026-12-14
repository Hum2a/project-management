import { hmacSha256Hex } from "@pm/core";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { scheduledShouldSync } from "../src/sync.ts";

const databaseUrl = process.env.DATABASE_URL ?? "";
const enabled = databaseUrl.startsWith("postgres") && !databaseUrl.includes("neon.tech");

async function call(path: string, init: RequestInit = {}, env: Record<string, string> = {}) {
  const request = new Request(`http://pm.test${path}`, init);
  return worker.fetch(request, { DATABASE_URL: databaseUrl, ADMIN_TOKEN: "test-admin", LINEAR_WEBHOOK_SECRET: "whsec", ...env, ASSETS: { fetch: () => Promise.resolve(new Response("asset")) } } as never, {} as ExecutionContext);
}

describe("ticket deep links and sync retry", () => {
  it("serves the app shell for a GitHub ticket path without redirecting", async () => {
    const response = await call("/issues/github%3AHum2a%2Fpostmark-valley%23180");
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toBe("asset");
  });

  it("retries a finished cursor while a source error is stored", () => {
    expect(scheduledShouldSync("done", true, false)).toBe(true);
    expect(scheduledShouldSync("done", false, false)).toBe(false);
    expect(scheduledShouldSync("issues", false, false)).toBe(true);
    expect(scheduledShouldSync("done", false, true)).toBe(true);
  });
});

describe.skipIf(!enabled)("worker API against Postgres", () => {
  it("returns read shapes, 404s, rejects a bad webhook, and requires admin for sync", async () => {
    const overview = await call("/api/overview");
    expect(overview.status).toBe(200);
    const overviewBody = await overview.json() as { totals: { created: number }; timeZone: string };
    expect(overviewBody.timeZone).toBe("Europe/London");
    expect(overviewBody.totals.created).toBeGreaterThan(0);
    expect(overview.headers.get("etag")).toBeTruthy();
    expect(overview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(overview.headers.get("cache-control")).toContain("private");

    const again = await call("/api/overview", { headers: { "if-none-match": overview.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);

    const missing = await call("/api/issues/does-not-exist");
    expect(missing.status).toBe(404);

    const issue = await call("/api/issues/LAB-1");
    expect(issue.status).toBe(200);
    const issueBody = await issue.json() as { identifier: string };
    expect(issueBody.identifier).toBe("LAB-1");

    for (const path of ["/api/agents", "/api/agents/grok", "/api/projects", "/api/flow", "/api/activity", "/api/issues", "/api/quality", "/api/sync", "/api/meta", "/api/patterns"]) {
      const response = await call(path);
      expect(response.status, path).toBe(200);
    }

    const denied = await call("/api/sync", { method: "POST", body: "{}" });
    expect(denied.status).toBe(401);
    const allowed = await call("/api/sync", { method: "POST", headers: { authorization: "Bearer test-admin" }, body: "{}" });
    expect(allowed.status).toBe(502);

    const raw = JSON.stringify({
      type: "Issue",
      action: "update",
      webhookTimestamp: Date.now(),
      webhookId: "wh-test",
      createdAt: new Date().toISOString(),
      data: { id: "sample:issue:1", title: "Sketch the archive schema", identifier: "LAB-1", updatedAt: new Date().toISOString() },
    });
    const bad = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "linear-signature": "00", "content-type": "application/json" } });
    expect(bad.status).toBe(401);

    const signature = await hmacSha256Hex("whsec", raw);
    const ok = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    expect(ok.status).toBe(200);
    const duplicate = await call("/api/linear/webhook", {
      method: "POST",
      body: raw,
      headers: { "linear-signature": signature, "linear-delivery": "delivery-test-1", "content-type": "application/json" },
    });
    const duplicateBody = await duplicate.json() as { duplicate?: boolean };
    expect(duplicate.status).toBe(200);
    expect(duplicateBody.duplicate).toBe(true);

    const limited = await call("/api/linear/webhook", { method: "POST", body: raw, headers: { "cf-connecting-ip": "203.0.113.9", "linear-signature": "00" } });
    expect([401, 429]).toContain(limited.status);
  });
});

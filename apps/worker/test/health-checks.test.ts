import { describe, expect, it } from "vitest";
import { API_ENDPOINTS } from "@pm/core";
import { healthCheckDefinitions, runHealthChecks } from "../src/health-checks.ts";
import type { Env } from "../src/env.ts";

const env = { ASSETS: { fetch: async () => new Response("<html>ok</html>", { status: 200 }) } } as unknown as Env;
describe("health checks", () => {
  it("covers every integration and surface, catalogued", () => {
    const ids = healthCheckDefinitions(env).map((c) => c.id);
    for (const id of ["database", "auth-config", "board-tokens", "mcp", "linear:primary", "linear:lifesmart", "github-api", "resend", "google-oauth", "sync", "webhooks-inbound", "cron-sync", "digest-email", "r2-archive", "cloudflare-bindings", "outbound-webhooks", "account-connections", "sources", "categories", "swarm", "desk", "content-schema", "content-pipeline", "content-planning", "content-platform-accounts", "content-budgets", "content-storage", "env-inventory"]) {
      expect(ids, id).toContain(id);
    }
    expect(API_ENDPOINTS.some((e) => e.method === "GET" && e.path === "/api/health-checks")).toBe(true);
    expect(API_ENDPOINTS.some((e) => e.method === "POST" && e.path === "/api/health-checks/run")).toBe(true);
  });
  it("runs one check, never leaks secret values, unknown id is null", async () => {
    const secretEnv = { ...env, RESEND_API_KEY: "re_supersecretvalue", MCP_ENABLED: "true" } as Env;
    const result = await runHealthChecks(secretEnv, { checkId: "env-inventory" });
    expect(result?.checks).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("supersecretvalue");
    expect(await runHealthChecks(secretEnv, { checkId: "nope" })).toBeNull();
  });
  it("external probes use injected fetch and report HTTP failure as red", async () => {
    const failing = (async () => new Response("{}", { status: 503 })) as typeof fetch;
    const result = await runHealthChecks({ ...env, GITHUB_TOKEN: "x", GITHUB_WEBHOOK_SECRET: "y" } as Env, { checkId: "github-api", fetchFn: failing });
    expect(result?.checks[0]?.status).toBe("red");
    expect(JSON.stringify(result)).not.toContain('"y"');
  });
});

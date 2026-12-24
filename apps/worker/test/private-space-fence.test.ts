import { afterEach, describe, expect, it, vi } from "vitest";
import { API_ENDPOINTS } from "@pm/core";
import { rememberPrincipal, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { privateSpaceFenceAllows, privateSpaceFenceEnabled } from "../src/private-space-fence.ts";
import { privateSpaceRoutePolicy } from "../src/routes-spaces.ts";

const account = "00000000-0000-4000-8000-000000000100";
const differentAccount = "00000000-0000-4000-8000-000000000102";
const space = "00000000-0000-4000-8000-000000000101";
const origin = "https://projects.example.test";
const owner: Principal = {
  kind: "session", account, sessionId: "fixture-session", userId: "fixture-owner",
  email: "owner@example.test", name: "Owner", role: "owner",
  accounts: [{ id: account, role: "owner", name: "Example" }],
};
const env = {
  DATABASE_URL: "postgres://localhost/fixture", SITE_ORIGIN: origin,
  PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: "true", PRIVATE_SPACE_METADATA_ENABLED: "true",
  PRIVATE_SPACE_PROJECTS_ENABLED: "true", PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true",
} as Env;

async function request(path: string, method = "GET", actor?: Principal, flags = env) {
  const req = new Request(origin + path, { method, headers: { origin } });
  if (actor) rememberPrincipal(req, actor);
  return worker.fetch(req, flags);
}

describe("closed private-space rehearsal: deny legacy data paths before auth", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not activate for absent or non-explicit rehearsal settings", async () => {
    expect(privateSpaceFenceEnabled({} as Env)).toBe(false);
    expect(privateSpaceFenceEnabled({ PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: "1" } as Env)).toBe(false);
    const unconfigured = { ...env, PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: undefined, LOG_DATABASE_URL: undefined };
    expect((await request("/api/logs", "GET", undefined, unconfigured)).status).toBe(401);
    expect((await request("/api/mcp", "POST", undefined, unconfigured)).status).toBe(404);
    expect((await request("/api/health", "GET", undefined, unconfigured)).status).toBe(200);
  });

  it("has an exhaustive reviewed catalog boundary, not a public/agent prefix allowlist", () => {
    const staticReads = new Set(["/api", "/api/health", "/api/version", "/api/openapi.json", "/api/agent-guide",
      "/api/auth/methods", "/api/auth/me", "/api/auth/callback/google", "/llms.txt"]);
    const authWrites = new Set(["/api/auth/link", "/api/auth/magic", "/api/auth/code", "/api/auth/google",
      "/api/auth/logout", "/api/auth/logout-all", "/api/auth/switch"]);
    const expected = API_ENDPOINTS.filter(e => privateSpaceRoutePolicy(e.method, e.path) !== null);
    expect(expected).toHaveLength(26);
    for (const endpoint of API_ENDPOINTS) {
      const path = endpoint.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, "fixture-id");
      const allowed = (endpoint.method === "GET" && staticReads.has(endpoint.path)) ||
        (endpoint.method === "POST" && authWrites.has(endpoint.path)) ||
        privateSpaceRoutePolicy(endpoint.method, endpoint.path) !== null;
      expect(privateSpaceFenceAllows(endpoint.method, path), endpoint.method + " " + endpoint.path).toBe(allowed);
    }
    expect(privateSpaceFenceAllows("GET", "/settings/spaces")).toBe(true);
    expect(privateSpaceFenceAllows("POST", "/settings/spaces")).toBe(false);
    expect(privateSpaceFenceAllows("GET", "/settings/spaces/extra")).toBe(false);
    // An unregistered or wrong-method scoped route can never slip through.
    expect(privateSpaceFenceAllows("GET", `/api/v2/accounts/${account}/spaces/${space}/files`)).toBe(false);
    expect(privateSpaceFenceAllows("POST", `/api/v2/accounts/${account}/spaces/${space}/projects/p-one/tickets`)).toBe(false);
    for (const malformed of [
      "/api//auth/me", "/api/%61uth/me", "/api/auth/me%2F..", "/api/auth/me/",
      `/api/v2/accounts/${account}/spaces/${space}/projects/x%2F..%2Ftickets`,
    ]) expect(privateSpaceFenceAllows("GET", malformed)).toBe(false);
  });

  it("denies legacy account, public, transport, direct-upload and provider paths with no database or exporter call", async () => {
    const sql = vi.spyOn(database, "getSql");
    const system = vi.spyOn(database, "getSystemSql");
    const paths = [
      ["GET", "/api/projects"], ["GET", "/api/issues?source=github"], ["GET", "/api/search/all?q=private"],
      ["GET", "/api/issues.csv"], ["GET", "/api/archive.jsonl"], ["GET", "/api/account/export"],
      ["GET", "/api/account/tokens"], ["GET", "/api/account/mcp-credentials"], ["POST", "/api/account/mcp-credentials/grant-all-access"],
      ["GET", "/api/public/content/videos"], ["POST", "/api/mcp"], ["GET", "/api/logs"],
      ["GET", "/api/board/inbox?for=humza"], ["GET", "/api/pings/inbox?for=humza"],
      ["GET", "/api/content/library"], ["GET", "/api/tickets/PRJ-1"], ["PATCH", "/api/tickets/PRJ-1"],
      ["POST", "/api/github/webhook"], ["POST", "/api/linear/webhook/lifesmart"], ["POST", "/api/sync/trigger"],
      ["PUT", "/api/content/uploads/fixture-upload-token-0000/parts/1"], ["GET", "/api/unknown"], ["GET", "/issues/PRJ-1"],
    ] as const;
    const principals: (Principal | undefined)[] = [undefined, owner, { kind: "owner", via: "admin" }, { kind: "token", account }, { kind: "mcp", account, agent: "dot", capabilities: ["read", "write", "admin", "super_admin"] }];
    for (const [method, path] of paths) {
      for (const actor of principals) {
        const result = await request(path, method, actor);
        expect(result.status, method + " " + path).toBe(503);
        expect(result.headers.get("cache-control")).toBe("private, no-store");
        expect(result.headers.get("x-content-type-options")).toBe("nosniff");
        expect(await result.json()).toEqual({ error: "route unavailable during private-space rehearsal" });
      }
    }
    expect(sql).not.toHaveBeenCalled();
    expect(system).not.toHaveBeenCalled();
    for (const malformed of ["/api/%70rojects", "/api/auth/me/../..//projects", "/api/auth/me%2F..%2Fprojects", "/api/auth/me/"]) {
      expect((await request(malformed, "GET", owner)).status).toBe(503);
    }
  });

  it("keeps the actual scoped handler's account, session and membership guards intact", async () => {
    const sql = vi.fn().mockResolvedValue([]);
    vi.spyOn(database, "getSql").mockReturnValue(sql as unknown as database.Sql);
    const path = `/api/v2/accounts/${account}/spaces/${space}`;
    expect((await request(path, "GET", { kind: "owner", via: "admin" })).status).toBe(401);
    expect((await request(path, "GET", { kind: "token", account })).status).toBe(401);
    expect((await request(path, "GET", { ...owner, sessionId: "mcp" })).status).toBe(401);
    expect((await request(path, "GET", { kind: "mcp", account, agent: "dot", capabilities: ["read", "write", "super_admin"] })).status).toBe(401);
    expect((await request(path.replace(account, differentAccount), "GET", owner)).status).toBe(404);
    expect(sql).not.toHaveBeenCalled();
    expect((await request(path, "GET", owner)).status).toBe(404); // no fallback owner grant
    expect(sql).toHaveBeenCalledOnce();
    expect((await request(path, "GET", owner, { ...env, PRIVATE_SPACE_METADATA_ENABLED: undefined })).status).toBe(503);
    expect((await request("/api/health")).status).toBe(200);
  });

  it("does not dispatch owner sync, provider sync, digest or archive cron while fenced", () => {
    const waitUntil = vi.fn();
    const sql = vi.spyOn(database, "getSql");
    const system = vi.spyOn(database, "getSystemSql");
    worker.scheduled({ cron: "0 * * * *" } as ScheduledController, env, { waitUntil } as unknown as ExecutionContext);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
    expect(system).not.toHaveBeenCalled();
  });
});

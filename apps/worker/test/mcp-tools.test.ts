import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashBoardToken } from "@pm/core";
import { currentAccount } from "../src/account-scope.ts";
import type { Env } from "../src/env.ts";
import { resolveAgentAuth } from "../src/agent-auth.ts";
import type { Sql } from "../src/db.ts";
import { createMcpTools } from "../src/mcp-tools.ts";
import { handleProjectsMcp } from "../src/mcp-http.ts";

const fake = vi.hoisted(() => ({ sql: vi.fn(), systemSql: vi.fn(), isolation: vi.fn() }));
vi.mock("../src/db.ts", async original => ({ ...(await original<typeof import("../src/db.ts")>()), getSql: () => fake.sql, getSystemSql: () => fake.systemSql }));
vi.mock("../src/accounts/session.ts", async original => ({
  ...(await original<typeof import("../src/accounts/session.ts")>()), databaseEnforcesIsolation: fake.isolation,
}));

const account = "00000000-0000-4000-8000-000000000002";
const token = "pm_mcp_" + "a".repeat(64);
const request = (value = token, headers: HeadersInit = {}) =>
  new Request("https://example.test/api/mcp", { headers: { ...headers, authorization: "Bearer " + value } });

async function configured(other: Partial<Env> = {}): Promise<Env> {
  return {
    ASSETS: {} as Env["ASSETS"],
    MCP_ENABLED: "true", ACCOUNTS_ENABLED: "true", DATABASE_URL: "postgres://fixture",
    AUTH_SECRET: "mock".repeat(8), SITE_ORIGIN: "https://example.test",
    MCP_READ_GRANTS: JSON.stringify([{ tokenHash: await hashBoardToken(token), accountId: account, agent: "dot", projectIds: ["p-one", "p-two"] }]),
    ...other,
  };
}

beforeEach(() => {
  fake.sql.mockReset().mockResolvedValue([]);
  fake.systemSql.mockReset().mockResolvedValue([]);
  fake.isolation.mockReset().mockResolvedValue(true);
});

describe("scoped Projects MCP tools", () => {
  it("does not fall back to owner, header, session or legacy credentials", async () => {
    const env = await configured();
    await expect(createMcpTools(request("github-secret", { "x-agent": "dot", cookie: "session=yes" }), env)).resolves.toBeNull();
    await expect(createMcpTools(request(), { ...env, ACCOUNTS_ENABLED: "false" })).resolves.toBeNull();
    await expect(createMcpTools(request(), { ...env, MCP_READ_GRANTS: "[]" })).resolves.toBeNull();
    await expect(createMcpTools(request(), { ...env, MCP_READ_GRANTS: "bad json" })).resolves.toBeNull();
    fake.isolation.mockResolvedValue(false);
    await expect(createMcpTools(request(), env)).resolves.toBeNull();
  });

  it("shares more than 100 explicit projects while preserving separate agent identity", async () => {
    const otherToken = "pm_mcp_" + "b".repeat(64);
    const ids = Array.from({ length: 125 }, (_, i) => `p-${i}`);
    const shared = [
      { tokenHash: await hashBoardToken(token), accountId: account, agent: "dot", projectSet: "shared" },
      { tokenHash: await hashBoardToken(otherToken), accountId: account, agent: "muse", projectSet: "shared" },
    ];
    const env = await configured({
      MCP_READ_GRANTS: JSON.stringify(shared),
      MCP_READ_PROJECT_SETS: JSON.stringify({ shared: { accountId: account, projectIds: ids } }),
    });
    for (const [credential, agent] of [[token, "dot"], [otherToken, "muse"]] as const) {
      const registry = (await createMcpTools(request(credential), env))!;
      fake.sql.mockResolvedValueOnce([{ id: "p-124" }]).mockResolvedValueOnce([]);
      await registry.call("projects_get_work", { spaceId: "p-124" });
      expect(fake.sql.mock.lastCall).toContain(JSON.stringify(agent === "muse" ? ["muse", "turtwig"] : ["dot"]));
      await expect(registry.call("projects_get_work", { spaceId: "p-125" })).rejects.toThrow("Not found");
    }
    const revoked = { ...env, MCP_READ_GRANTS: JSON.stringify(shared.slice(1)) };
    await expect(createMcpTools(request(), revoked)).resolves.toBeNull();
    await expect(createMcpTools(request(otherToken), revoked)).resolves.not.toBeNull();
  });

  it("fails closed on missing, malformed, wildcard and cross-account shared sets", async () => {
    const entry = { tokenHash: await hashBoardToken(token), accountId: account, agent: "dot", projectSet: "shared" };
    const valid = { shared: { accountId: account, projectIds: ["p-one"] } };
    const env = await configured({ MCP_READ_GRANTS: JSON.stringify([entry]) });
    for (const manifest of [undefined, "[]", "{", JSON.stringify({ shared: { ...valid.shared, projectIds: ["*"] } }),
      JSON.stringify({ shared: { ...valid.shared, accountId: "00000000-0000-4000-8000-000000000003" } })]) {
      await expect(createMcpTools(request(), { ...env, MCP_READ_PROJECT_SETS: manifest })).resolves.toBeNull();
    }
    await expect(createMcpTools(request(), { ...env, MCP_READ_PROJECT_SETS: JSON.stringify(valid),
      MCP_READ_GRANTS: JSON.stringify([{ ...entry, projectIds: ["p-one"] }]) })).resolves.toBeNull();
  });

  it("never sends a misrouted MCP credential to GitHub", async () => {
    const send = vi.fn<typeof fetch>();
    await expect(resolveAgentAuth(fake.sql as unknown as Sql, request(), send)).resolves.toMatchObject({ ok: false, status: 401 });
    expect(send).not.toHaveBeenCalled();
    expect(fake.sql).not.toHaveBeenCalled();
  });

  it("binds the account, restricts spaces and rejects a sibling reference before any query", async () => {
    const registry = (await createMcpTools(request(token, { "x-agent": "grok" }), await configured()))!;
    await expect(registry.call("projects_get_ticket", { spaceId: "ungranted", ticketRef: "PRJ-12" })).rejects.toThrow("Not found");
    await expect(registry.call("projects_get_work", { spaceId: "p-one", agent: "grok" })).rejects.toThrow("Invalid arguments");
    expect(fake.sql).not.toHaveBeenCalled();
    fake.sql.mockImplementationOnce((s: TemplateStringsArray, ...args: unknown[]) => {
      expect(currentAccount()).toBe(account);
      expect(s.join("?")).toMatch(/account_id = \?::uuid[\s\S]+id IN/);
      expect(args).toEqual([account, false, JSON.stringify(["p-one", "p-two"]), 21, 0]);
      return Promise.resolve([{ id: "p-one", name: "One" }]);
    });
    await expect(registry.call("projects_list_spaces", {})).resolves.toEqual({ items: [{ spaceId: "p-one", name: "One" }], nextCursor: null });
  });

  it("binds ticket and both edge reads to the same account and project; emits no raw fields", async () => {
    const registry = (await createMcpTools(request(), await configured()))!;
    fake.sql
      .mockResolvedValueOnce([{ id: "p-one" }])
      .mockResolvedValueOnce([{ id: "correct", display_id: "PRJ-12", title: "Ticket", description: "not in projection", raw: { secret: "hidden" } }])
      .mockResolvedValueOnce([{ identifier: "ADE-1", display_id: "linear:ADE-1", type: "blocks" }])
      .mockResolvedValueOnce([]);
    const result = await registry.call("projects_get_ticket", { spaceId: "p-one", ticketRef: "PRJ-12" });
    expect(result).toMatchObject({ ticketRef: "PRJ-12", dependencies: [{ ticketRef: "ADE-1" }] });
    expect(result).not.toHaveProperty("raw");
    expect(result).not.toHaveProperty("description");
    for (const [s, ...args] of fake.sql.mock.calls) {
      expect((s as string[]).join("?")).toContain("account_id");
      expect(args).toContain(account);
      expect(args).toContain("p-one");
    }
    expect(fake.sql.mock.calls[1]![0].join("?")).toContain("project_id");
    expect(fake.sql.mock.calls[2]![0].join("?")).toContain("b.project_id");
    expect(fake.sql.mock.calls[3]![0].join("?")).toContain("b.project_id");
  });

  it("binds the work list to credential agent and does not reuse a cursor across tools or spaces", async () => {
    const registry = (await createMcpTools(request(token, { "x-agent": "grok" }), await configured()))!;
    fake.sql.mockResolvedValueOnce([{ id: "p-one" }]).mockResolvedValueOnce([{ display_id: "PRJ-1" }, { display_id: "PRJ-2" }]);
    const data = await registry.call("projects_get_work", { spaceId: "p-one", limit: 1 }) as { nextCursor: string };
    expect(data.nextCursor).toMatch(/^1\.[a-f0-9]{64}$/);
    expect(fake.sql.mock.calls[1]).toContain(JSON.stringify(["dot"]));
    await expect(registry.call("projects_list_spaces", { cursor: data.nextCursor })).rejects.toThrow("Invalid arguments");
    fake.sql.mockResolvedValueOnce([{ id: "p-two" }]);
    await expect(registry.call("projects_get_work", { spaceId: "p-two", cursor: data.nextCursor })).rejects.toThrow("Invalid arguments");
  });

  it("accepts an owner-issued database credential with no env manifest", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    fake.systemSql
      .mockResolvedValueOnce([{ account_id: account, agent: "muse", project_ids: ["p-one"], scope_kind: "legacy-unclassified" }])
      .mockResolvedValueOnce([]);
    fake.sql.mockResolvedValueOnce([{ id: "p-one", name: "One" }]);
    const registry = (await createMcpTools(request(), env))!;
    expect(registry).not.toBeNull();
    await expect(registry.call("projects_list_spaces", {})).resolves.toEqual({
      items: [{ spaceId: "p-one", name: "One" }], nextCursor: null,
    });
    // Unknown/revoked database credential resolves to nothing.
    fake.systemSql.mockResolvedValue([]);
    await expect(createMcpTools(request(), env)).resolves.toBeNull();
  });

  it("exposes every endpoint through projects_call_endpoint, gated by capabilities", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    fake.systemSql
      .mockResolvedValueOnce([{
        account_id: account, agent: "muse", project_ids: ["p-one"],
        capabilities: ["read", "write", "admin", "super_admin"], scope_kind: "legacy-unclassified", created_by: "user-1",
      }])
      .mockResolvedValueOnce([]);
    const seen: string[] = [];
    const registry = (await createMcpTools(request(), env, async (internal) => {
      seen.push(`${internal.method} ${new URL(internal.url).pathname}`);
      return Response.json({ ok: true });
    }))!;
    const who = await registry.call("projects_whoami", {}) as { capabilities: string[]; endpointCount: number };
    expect(who.capabilities).toContain("super_admin");
    expect(who.endpointCount).toBeGreaterThan(250);
    const listed = await registry.call("projects_list_endpoints", { q: "swarm assign" }) as { total: number };
    expect(listed.total).toBeGreaterThan(0);
    await expect(registry.call("projects_call_endpoint", {
      method: "POST", path: "/api/swarm/assign", body: { agent: "muse", ticketRefs: [] },
    })).resolves.toEqual({ status: 200, body: { ok: true } });
    expect(seen).toEqual(["POST /api/swarm/assign"]);
    await expect(registry.call("projects_call_endpoint", { method: "GET", path: "/api/nope" }))
      .rejects.toThrow();
  });

  it("never dispatches account-wide reads or writes for an explicitly project-list key, even with all capabilities", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined, MCP_EXPLICIT_SCOPES: undefined });
    fake.systemSql.mockResolvedValueOnce([{
      account_id: account, agent: "dot", project_ids: ["p-one"],
      capabilities: ["read", "write", "admin", "super_admin"], scope_kind: "project-list",
    }]).mockResolvedValueOnce([]);
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const registry = (await createMcpTools(request(), env, dispatch))!;
    // Scope enforcement is persisted, not dependent on the issuance flag.
    await expect(registry.call("projects_whoami", {})).resolves.toMatchObject({ scopeKind: "project-list" });
    for (const endpoint of [
      { method: "GET", path: "/api/projects" },
      { method: "GET", path: "/api/issues", query: { project: "p-one" } },
      { method: "POST", path: "/api/tickets", body: { project: "p-one" } },
      { method: "GET", path: "/api/account/mcp-credentials" },
    ]) await expect(registry.call("projects_call_endpoint", endpoint)).resolves.toMatchObject({ status: 403 });
    expect(dispatch).not.toHaveBeenCalled();
    await expect(registry.call("projects_get_work", { spaceId: "p-two" })).rejects.toThrow("Not found");
    fake.sql.mockResolvedValueOnce([{ id: "p-one" }]).mockResolvedValueOnce([]);
    await expect(registry.call("projects_get_work", { spaceId: "p-one" })).resolves.toMatchObject({ items: [] });
  });

  it("explicit account-wide keys cover new projects but cannot impersonate a human session", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    fake.systemSql.mockResolvedValueOnce([{
      account_id: account, agent: "dot", project_ids: ["p-one"],
      capabilities: ["read", "write", "admin", "super_admin"], scope_kind: "account-wide",
    }]).mockResolvedValueOnce([]);
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const registry = (await createMcpTools(request(), env, dispatch))!;
    fake.sql.mockResolvedValueOnce([{ id: "new-project" }]).mockResolvedValueOnce([]);
    await expect(registry.call("projects_get_work", { spaceId: "new-project" })).resolves.toMatchObject({ items: [] });
    // The target must still exist in the authenticated account.
    fake.sql.mockResolvedValueOnce([]);
    await expect(registry.call("projects_get_work", { spaceId: "other-account" })).rejects.toThrow("Not found");
    await expect(registry.call("projects_call_endpoint", { method: "GET", path: "/api/projects" })).resolves.toMatchObject({ status: 200 });
    await expect(registry.call("projects_call_endpoint", { method: "GET", path: "/api/account/mcp-credentials" })).resolves.toMatchObject({ status: 403 });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("does not grant fixed read tools without read capability, or infer a missing scope kind", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    fake.systemSql.mockResolvedValueOnce([{
      account_id: account, agent: "dot", project_ids: ["p-one"], capabilities: ["write"], scope_kind: "project-list",
    }]).mockResolvedValueOnce([]);
    const registry = (await createMcpTools(request(), env))!;
    await expect(registry.call("projects_list_spaces", {})).rejects.toThrow("Not found");
    expect(fake.sql).not.toHaveBeenCalled();
    fake.systemSql.mockResolvedValueOnce([{ account_id: account, agent: "dot", project_ids: ["p-one"], capabilities: ["read"] }]);
    await expect(createMcpTools(request(), env)).resolves.toBeNull();
  });

  it("resolves database keys pre-account without touching the scoped client (MCP 503 regression)", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    // Production getSql throws synchronously outside an account scope;
    // the credential lookup runs before any scope exists.
    fake.sql.mockImplementation(() => { currentAccount(); return Promise.resolve([]); });
    fake.systemSql
      .mockResolvedValueOnce([{ account_id: account, agent: "claude", project_ids: ["p-one"], scope_kind: "legacy-unclassified" }])
      .mockResolvedValueOnce([]);
    const registry = await createMcpTools(request(), env);
    expect(registry).not.toBeNull();
    expect(fake.systemSql.mock.calls[0]![0].join("?")).toContain("account_for_mcp_token");
    // Unknown well-formed key: resolves to null (401), never throws (503).
    fake.systemSql.mockResolvedValue([]);
    await expect(createMcpTools(request("pm_mcp_" + "c".repeat(64)), env)).resolves.toBeNull();
  });

  it("distinguishes database lookup failures from invalid credentials at the HTTP boundary", async () => {
    const env = await configured({ MCP_READ_GRANTS: undefined });
    const post = () => new Request("https://example.test/api/mcp", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const options = { enabled: true, authorize: (req: Request) => createMcpTools(req, env) };
    fake.systemSql.mockRejectedValueOnce(new Error("private db error"));
    const unavailable = await handleProjectsMcp(post(), options);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: "MCP unavailable", code: "mcp_db_lookup_failed" });
    fake.systemSql.mockResolvedValueOnce([]);
    const denied = await handleProjectsMcp(post(), options);
    expect(denied.status).toBe(401);
    expect(fake.isolation).not.toHaveBeenCalled();
  });

  it("denies writes for a read-only legacy grant", async () => {
    const env = await configured();
    const registry = (await createMcpTools(request(), env, async () => Response.json({ ok: true })))!;
    await expect(registry.call("projects_call_endpoint", {
      method: "POST", path: "/api/swarm/assign", body: {},
    })).resolves.toMatchObject({ status: 403 });
  });
});

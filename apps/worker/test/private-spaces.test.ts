import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentAccount } from "../src/account-scope.ts";
import { rememberPrincipal, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";

const account = "00000000-0000-4000-8000-000000000100";
const foreignAccount = "00000000-0000-4000-8000-000000000102";
const space = "00000000-0000-4000-8000-000000000101";
const origin = "https://projects.example.test";
const base = `/api/v2/accounts/${account}/spaces`;
const owner: Principal = {
  kind: "session", account, sessionId: "fixture-session",
  userId: "fixture-owner", email: "owner@example.test", name: "Owner", role: "owner",
  accounts: [{ id: account, name: "Example", role: "owner" }],
};

async function call(path: string, actor: Principal = owner, method = "GET", body?: unknown, enabled = true, projectsEnabled = false) {
  const request = new Request(origin + path, {
    method, headers: { "content-type": "application/json", origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  rememberPrincipal(request, actor);
  return worker.fetch(request, {
    DATABASE_URL: "postgres://localhost/fixture", SITE_ORIGIN: origin,
    PRIVATE_SPACE_METADATA_ENABLED: enabled ? "true" : undefined,
    PRIVATE_SPACE_PROJECTS_ENABLED: projectsEnabled ? "true" : undefined,
  } as Env);
}

describe("private space metadata API", () => {
  const sql = vi.fn();
  beforeEach(() => {
    sql.mockReset();
    vi.spyOn(database, "getSql").mockReturnValue(sql as unknown as database.Sql);
  });
  afterEach(() => vi.restoreAllMocks());

  it("is off by default and rejects owner-token fallback, MCP impersonation and other account ids", async () => {
    expect((await call(base, owner, "GET", undefined, false)).status).toBe(503);
    expect((await call(base, { kind: "owner", via: "admin" })).status).toBe(401);
    expect((await call(base, { ...owner, sessionId: "mcp" })).status).toBe(401);
    expect((await call(base.replace(account, foreignAccount))).status).toBe(404);
    expect(sql).not.toHaveBeenCalled();
  });

  it("does not turn account owner status into content membership", async () => {
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      expect(currentAccount()).toBe(account);
      expect(parts.join("?")).toContain("JOIN space_memberships");
      expect(args).toEqual([account, owner.userId]);
      return Promise.resolve([]);
    }).mockResolvedValueOnce([]);
    const listed = await call(base);
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    expect(await listed.json()).toEqual({ spaces: [] });
    expect((await call(`${base}/${space}`)).status).toBe(404);
  });

  it("uses a separate metadata management query for admins and never grants themselves membership", async () => {
    const admin: Principal = { ...owner, role: "admin", userId: "fixture-admin" };
    sql.mockResolvedValueOnce([{ id: space, name: "Space", created_at: null }]);
    const result = await call(`${base}/manage`, admin);
    expect(await result.json()).toEqual({ spaces: [{ id: space, name: "Space", createdAt: null, role: null }] });
    const before = sql.mock.calls.length;
    expect((await call(`${base}/${space}/members/fixture-admin`, admin, "PUT", { role: "admin" })).status).toBe(403);
    expect(sql).toHaveBeenCalledTimes(before);
    const member: Principal = { ...owner, role: "member" };
    expect((await call(`${base}/manage`, member)).status).toBe(403);
  });

  it("requires the second project flag, explicit membership and a same-account assignment for paginated project reads", async () => {
    const path = `${base}/${space}/projects`;
    expect((await call(path)).status).toBe(503);
    expect((await call(path + "?limit=0", owner, "GET", undefined, true, true)).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      const statement = parts.join("?");
      expect(currentAccount()).toBe(account);
      expect(statement).toContain("JOIN space_memberships");
      expect(statement).toContain("FROM space_project_assignments");
      expect(statement).toContain("p.account_id = a.account_id");
      expect(args).toEqual([owner.userId, 2, 0, account, space]);
      return Promise.resolve([
        { id: "p-one", name: "One", state: "active", progress: 0.5, updated_at: null, raw: { hidden: true }, url: "private-url" },
        { id: "p-two", name: "Two", state: "active", progress: null, updated_at: null },
      ]);
    }).mockResolvedValueOnce([]);
    const listed = await call(path + "?limit=1", owner, "GET", undefined, true, true);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    expect(await listed.json()).toEqual({ projects: [{ id: "p-one", name: "One", state: "active", progress: 0.5, updatedAt: null }], nextOffset: 1 });
    expect((await call(path + "/guessed-id", owner, "GET", undefined, true, true)).status).toBe(404);
  });

  it("makes assignments owner-only and never silently moves a conflicting project", async () => {
    const path = `${base}/${space}/projects/p-one`;
    expect((await call(path, { ...owner, role: "admin" }, "PUT", undefined, true, true)).status).toBe(403);
    expect(sql).not.toHaveBeenCalled();
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      const statement = parts.join("?");
      expect(statement).toContain("ON CONFLICT (account_id, project_id)");
      expect(statement).toContain("space_project_assignments.space_id = excluded.space_id");
      expect(statement).toContain("INSERT INTO account_audit");
      expect(args).toContain(account);
      expect(args).toContain(space);
      expect(args).toContain(owner.userId);
      return Promise.resolve([]);
    }).mockResolvedValueOnce([{ known: true }]);
    expect((await call(path, owner, "PUT", undefined, true, true)).status).toBe(409);
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ known: false }]);
    expect((await call(path, owner, "PUT", undefined, true, true)).status).toBe(404);
    sql.mockImplementationOnce((parts: TemplateStringsArray) => {
      expect(parts.join("?")).toContain("DELETE FROM space_project_assignments");
      expect(parts.join("?")).not.toContain("DELETE FROM projects");
      return Promise.resolve([{ project_id: "p-one" }]);
    });
    expect(await (await call(path, owner, "DELETE", undefined, true, true)).json()).toEqual({ ok: true });
  });

  it("validates grant role and binds explicit actor, account, space and member with audit in one statement", async () => {
    const path = `${base}/${space}/members/fixture-member`;
    expect((await call(path, owner, "PUT", { role: "owner" })).status).toBe(400);
    expect((await call(base, owner, "POST", { name: "é".repeat(2500) })).status).toBe(413);
    expect(sql).not.toHaveBeenCalled();
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      const statement = parts.join("?");
      expect(currentAccount()).toBe(account);
      expect(statement).toContain("INSERT INTO space_memberships");
      expect(statement).toContain("owner.role = 'owner'");
      expect(statement).toContain("INSERT INTO account_audit");
      expect(args).toContain(account);
      expect(args).toContain(space);
      expect(args).toContain(owner.userId);
      expect(args).toContain("fixture-member");
      return Promise.resolve([{ user_id: "fixture-member", role: "reader" }]);
    });
    expect(await (await call(path, owner, "PUT", { role: "reader" })).json()).toEqual({
      member: { userId: "fixture-member", role: "reader" },
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentAccount } from "../src/account-scope.ts";
import { rememberPrincipal, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { privateSpaceRoutePolicy } from "../src/routes-spaces.ts";
import { API_ENDPOINTS } from "@pm/core";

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

async function call(path: string, actor: Principal = owner, method = "GET", body?: unknown, enabled = true, projectsEnabled = false, ticketsEnabled = false, rehearsal = false, databaseUrl = "postgres://localhost/fixture") {
  const request = new Request(origin + path, {
    method, headers: { "content-type": "application/json", origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  rememberPrincipal(request, actor);
  return worker.fetch(request, {
    DATABASE_URL: databaseUrl, SITE_ORIGIN: origin,
    PRIVATE_SPACE_METADATA_ENABLED: enabled ? "true" : undefined,
    PRIVATE_SPACE_PROJECTS_ENABLED: projectsEnabled ? "true" : undefined,
    PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: ticketsEnabled ? "true" : undefined,
    PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: rehearsal ? "true" : undefined,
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

  it("uses an explicit deny-by-default policy for every staged route", () => {
    const paths = API_ENDPOINTS.filter(e => e.path.startsWith("/api/v2/accounts/:accountId/spaces"));
    expect(paths).toHaveLength(28);
    for (const endpoint of paths) expect(privateSpaceRoutePolicy(endpoint.method, endpoint.path)).not.toBeNull();
    expect(privateSpaceRoutePolicy("POST", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/tickets")).toBeNull();
    expect(privateSpaceRoutePolicy("GET", "/api/v2/accounts/:accountId/spaces/:spaceId/projects/:projectId/files")).toBeNull();
  });

  it("the human summary marker only tightens the existing native list and blocks remote or open rehearsal before querying", async () => {
    const path = `${base}/${space}/projects/p-one/tickets`;
    const marker = path + "?rehearsal=human-summary";
    const query = vi.fn().mockResolvedValue([]);
    (sql as unknown as { query: typeof query }).query = query;
    expect((await call(marker, owner, "GET", undefined, true, true, false, true)).status).toBe(503);
    expect((await call(marker, owner, "GET", undefined, true, true, true, false)).status).toBe(503);
    expect((await call(marker, owner, "GET", undefined, true, true, true, true, "postgres://example.test/fixture")).status).toBe(503);
    expect((await call(marker, owner, "GET", undefined, true, true, true, true, "postgres://localhost/fixture?host=remote.example.test")).status).toBe(503);
    expect((await call(path + "?rehearsal=other", owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
    expect((await call(marker, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect((await call(path, owner, "GET", undefined, true, true, true, false)).status).toBe(404);
    for (const [statement,args] of query.mock.calls) {
      expect(statement).toContain("JOIN space_memberships");
      expect(statement).toContain("JOIN space_project_assignments");
      expect(statement).toContain("n.origin='api'");
      expect(args).toEqual([account,owner.userId,space,"p-one",51,0]);
    }
  });
  it("closed detail marker reuses explicit scope and projects only validated bounded metadata", async () => {
    const path = `${base}/${space}/projects/p-one/tickets/PRJ-12`;
    const marker=path+"?rehearsal=human-detail";
    const row={identifier:"PRJ-12",title:"Synthetic ticket",status:"todo",updated_at:"2026-12-24T12:00:00Z",
      ticket_type:"bug",priority:2,estimate:3,due_date:"2027-01-03",created_at:"2026-12-20T12:00:00Z",completed_at:null,
      description:"excluded",raw:{private:"excluded"},links:["excluded"],assignee_id:"excluded"};
    const query = vi.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([row]).mockResolvedValueOnce([{...row,ticket_type:"unknown",priority:999,estimate:99999,due_date:"not a date",created_at:"not a date"}]).mockResolvedValueOnce([]);
    (sql as unknown as { query: typeof query }).query=query;
    expect((await call(marker,owner,"GET",undefined,true,true,false,true)).status).toBe(503);
    expect((await call(marker,owner,"GET",undefined,true,true,true,false)).status).toBe(503);
    expect((await call(marker,owner,"GET",undefined,true,true,true,true,"postgres://remote.example.test/fixture")).status).toBe(503);
    expect((await call(marker,owner,"GET",undefined,true,true,true,true,"postgres://localhost/fixture?host=remote.example.test")).status).toBe(503);
    expect((await call(path+"?rehearsal=human-summary",owner,"GET",undefined,true,true,true,true)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
    const detail=await call(marker,owner,"GET",undefined,true,true,true,true);
    expect(detail.headers.get("cache-control")).toBe("private, no-store");
    expect(await detail.json()).toEqual({ticket:{key:"PRJ-12",title:"Synthetic ticket",status:"todo",updatedAt:"2026-12-24T12:00:00.000Z",
      type:"bug",priority:2,estimate:3,dueDate:"2027-01-03",createdAt:"2026-12-20T12:00:00.000Z",completedAt:null}});
    const legacy=await call(path,owner,"GET",undefined,true,true,true,false);
    expect(await legacy.json()).toEqual({ticket:{key:"PRJ-12",title:"Synthetic ticket",status:"todo",updatedAt:row.updated_at}});
    expect(await (await call(marker,owner,"GET",undefined,true,true,true,true)).json()).toMatchObject({ticket:{type:null,priority:null,estimate:null,dueDate:null,createdAt:null}});
    expect((await call(marker,owner,"GET",undefined,true,true,true,true)).status).toBe(404);
    for(const [statement,args] of query.mock.calls){
      expect(statement).toContain("JOIN space_memberships");expect(statement).toContain("JOIN space_project_assignments");
      expect(statement).toContain("n.account_id=i.account_id");expect(statement).toContain("n.origin='api'");
      expect(statement).not.toContain("i.description");expect(statement).not.toContain("SELECT *");
      expect(args).toEqual([account,owner.userId,space,"p-one",12]);
    }
  });
  it("native body read is separately loopback-gated, bounded, and uses the same exact scope without any broadening", async () => {
    const path=`${base}/${space}/projects/p-one/tickets/PRJ-12`;
    const bodyPath=path+"?rehearsal=human-body";
    const synthetic="<script>not executable</script> [text](https://example.invalid/fixture)";
    const row={identifier:"PRJ-12",body:synthetic,truncated:false,raw:{private:"excluded"},description:"excluded-other-field"};
    const query=vi.fn().mockResolvedValueOnce([row])
      .mockResolvedValueOnce([{identifier:"PRJ-12",body:"🟦".repeat(4000),truncated:true}])
      .mockResolvedValueOnce([{identifier:"PRJ-12",body:"x".repeat(4001),truncated:true}])
      .mockResolvedValueOnce([{identifier:"PRJ-99",body:"wrong resource",truncated:false}])
      .mockResolvedValueOnce([]);
    (sql as unknown as {query:typeof query}).query=query;
    expect((await call(bodyPath,owner,"GET",undefined,true,true,false,true)).status).toBe(503);
    expect((await call(bodyPath,owner,"GET",undefined,true,true,true,false)).status).toBe(503);
    expect((await call(bodyPath,owner,"GET",undefined,true,true,true,true,"postgres://remote.example.test/fixture")).status).toBe(503);
    expect((await call(bodyPath,owner,"GET",undefined,true,true,true,true,"postgres://localhost/fixture?host=remote.example.test")).status).toBe(503);
    expect((await call(path.replace("/PRJ-12","")+"?rehearsal=human-body",owner,"GET",undefined,true,true,true,true)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
    const result=await call(bodyPath,owner,"GET",undefined,true,true,true,true);
    expect(result.status).toBe(200);expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ticket:{key:"PRJ-12",body:synthetic,truncated:false}});
    const bounded=await (await call(bodyPath,owner,"GET",undefined,true,true,true,true)).json() as {ticket:{body:string;truncated:boolean}};
    expect(Array.from(bounded.ticket.body).length).toBe(4000);expect(bounded.ticket.truncated).toBe(true);
    for(let i=0;i<3;i++)expect((await call(bodyPath,owner,"GET",undefined,true,true,true,true)).status).toBe(404);
    for(const [statement,args] of query.mock.calls){
      expect(statement).toContain("JOIN space_memberships");expect(statement).toContain("JOIN space_project_assignments");
      expect(statement).toContain("n.account_id=i.account_id");expect(statement).toContain("n.origin='api'");expect(statement).toContain("i.scope_key IS NULL");
      expect(statement).toContain("left(i.description,$6)");expect(statement).toContain("char_length(i.description)");
      expect(statement).not.toContain("SELECT *");expect(statement).not.toContain("attachments");expect(statement).not.toContain("comments");
      expect(args).toEqual([account,owner.userId,space,"p-one",12,4000]);
    }
  });
  it("native comments read is separately loopback-gated, bounded, and uses the same exact scope", async () => {
    const path = `${base}/${space}/projects/p-one/tickets/PRJ-12/comments?rehearsal=human-comments`;
    const synthetic = "<script>not executable</script> [text](https://example.invalid/fixture)";
    const rows = [
      { identifier: "PRJ-12", id: "c-1", user_name: "Synthetic Author", author_agent: "dot", body: synthetic, truncated: false, created_at: "2027-01-02T03:04:05Z" },
      { identifier: "PRJ-12", id: "c-2", user_name: null, author_agent: "muse", body: "x".repeat(2000), truncated: true, created_at: null },
    ];
    const query = vi.fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([{ identifier: "PRJ-12", id: "c-3", body: "x".repeat(2001), truncated: true }])
      .mockResolvedValueOnce([]);
    (sql as unknown as { query: typeof query }).query = query;
    const unmarked = `${base}/${space}/projects/p-one/tickets/PRJ-12/comments`;
    expect((await call(unmarked, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect((await call(path, owner, "GET", undefined, true, true, false, true)).status).toBe(503);
    expect((await call(path, owner, "GET", undefined, true, true, true, false)).status).toBe(503);
    expect((await call(path, owner, "GET", undefined, true, true, true, true, "postgres://remote.example.test/fixture")).status).toBe(503);
    expect((await call(path, owner, "GET", undefined, true, true, true, true, "postgres://localhost/fixture?host=remote.example.test")).status).toBe(503);
    expect((await call(`${base}/${space}/projects/p-one/tickets?rehearsal=human-comments`, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
    const result = await call(path, owner, "GET", undefined, true, true, true, true);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({
      comments: [
        { authorName: "Synthetic Author", authorAgent: "dot", body: synthetic, truncated: false, createdAt: "2027-01-02T03:04:05.000Z" },
        { authorName: null, authorAgent: "muse", body: "x".repeat(2000), truncated: true, createdAt: null },
      ],
      nextOffset: null,
    });
    expect((await call(path, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect((await call(path, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    for (const [statement, args] of query.mock.calls) {
      expect(statement).toContain("JOIN space_memberships");
      expect(statement).toContain("JOIN space_project_assignments");
      expect(statement).toContain("n.account_id=i.account_id");
      expect(statement).toContain("n.origin='api'");
      expect(statement).toContain("i.scope_key IS NULL");
      expect(statement).toContain("JOIN comments c");
      expect(statement).toContain("c.deleted_at IS NULL");
      expect(statement).toContain("left(p.body,$7)");
      expect(statement).not.toContain("SELECT *");
      expect(statement).not.toContain("c.raw");
      expect(statement).not.toContain("c.url");
      expect(statement).not.toContain("author_login");
      expect(args).toEqual([account, owner.userId, space, "p-one", 12, 21, 2000, 0]);
    }
  });
  it("native relation read requires rehearsal and projects only bounded native peer keys and relation kinds", async () => {
    const path = `${base}/${space}/projects/p-one/tickets/PRJ-12/relations?rehearsal=human-relations`;
    const query = vi.fn()
      .mockResolvedValueOnce([{ identifier: "PRJ-12", peer_key: "PRJ-21", kind: "blockedBy", raw: "must not return" }])
      .mockResolvedValueOnce([{ identifier: "PRJ-12", peer_key: null, kind: null }])
      .mockResolvedValueOnce([{ identifier: "PRJ-12", peer_key: "import:21", kind: "related" }])
      .mockResolvedValueOnce([]);
    (sql as unknown as { query: typeof query }).query = query;
    expect((await call(path.split("?")[0]!, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect((await call(path, owner, "GET", undefined, true, true, false, true)).status).toBe(503);
    expect((await call(path, owner, "GET", undefined, true, true, true, false)).status).toBe(503);
    expect((await call(path, owner, "GET", undefined, true, true, true, true, "postgres://remote.example.test/fixture")).status).toBe(503);
    expect((await call(path+"&limit=51", owner, "GET", undefined, true, true, true, true)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
    const result = await call(path, owner, "GET", undefined, true, true, true, true);
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ key:"PRJ-12",relations:[{key:"PRJ-21",kind:"blockedBy"}],nextOffset:null });
    const empty = await call(path, owner, "GET", undefined, true, true, true, true);
    expect(await empty.json()).toEqual({ key:"PRJ-12",relations:[],nextOffset:null });
    expect((await call(path, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    expect((await call(path, owner, "GET", undefined, true, true, true, true)).status).toBe(404);
    for (const [statement,args] of query.mock.calls) {
      expect(statement).toContain("JOIN space_memberships");
      expect(statement).toContain("JOIN space_project_assignments");
      expect(statement).toContain("i.project_id=v.project_id");
      expect(statement).toContain("n.origin='api'");
      expect(statement).toContain("JOIN eligible peer ON peer.account_id=t.account_id");
      expect(statement).toContain("JOIN issue_relations r ON r.account_id=t.account_id");
      expect(statement).toContain("SELECT DISTINCT peer.identifier");
      expect(statement).not.toContain("r.raw");
      expect(statement).not.toContain("SELECT *");
      expect(args).toEqual([account,owner.userId,space,"p-one",12,21,0]);
    }
  });
  it("requires every gate, uses one exact scoped SQL statement and admits only title-only changes", async () => {
    const path = `${base}/${space}/projects/p-one/tickets/PRJ-12`;
    const query = vi.fn().mockResolvedValueOnce([]);
    (sql as unknown as { query: typeof query }).query = query;
    expect((await call(path, owner, "GET", undefined, true, true)).status).toBe(503);
    expect((await call(path, owner, "PATCH", { title: "New", status: "done" }, true, true, true)).status).toBe(400);
    expect((await call(path.replace("PRJ-12","PRJ-99999999999"), owner, "GET", undefined, true, true, true)).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
    expect((await call(path, owner, "PATCH", { title: "New" }, true, true, true)).status).toBe(404);
    const [statement, args] = query.mock.calls[0]!;
    expect(statement).toContain("m.role IN ('editor','admin')");
    expect(statement).toContain("JOIN space_project_assignments");
    expect(statement).toContain("n.account_id=i.account_id");
    expect(statement).toContain("pm_space_log_rename");
    expect(statement).toContain("INSERT INTO issue_events");
    expect(statement).toContain("pm_space_lock_project(p.account_id,p.id)");
    expect(statement).toContain("pm_space_ticket_rename_safe(i.account_id,i.id,i.identifier,v.slug)");
    expect(args.slice(0,6)).toEqual([account,owner.userId,space,"p-one",12,"New"]);
    expect(query).toHaveBeenCalledTimes(1);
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

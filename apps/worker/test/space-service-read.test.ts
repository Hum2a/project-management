import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashBoardToken } from "@pm/core";
import { currentAccount } from "../src/account-scope.ts";
import { rememberPrincipal, resetIsolationCheckForTests, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";

const origin = "https://projects.example.test";
const account = "00000000-0000-4000-8000-000000000100";
const spaceId = "00000000-0000-4000-8000-000000000101";
const credentialId = "00000000-0000-4000-8000-000000000102";
const principalId = "00000000-0000-4000-8000-000000000103";
const foreignAccount = "00000000-0000-4000-8000-000000000104";
const fixtureKey = "pm_space_service_" + "a".repeat(64);
const base = `/api/v2/accounts/${account}/spaces/${spaceId}/service/projects`;
const env = {
  DATABASE_URL: "postgres://localhost/fixture", SITE_ORIGIN: origin, ACCOUNTS_ENABLED: "true",
  AUTH_SECRET: "fixture-only-placeholder-long-enough",
  PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: "true", PRIVATE_SPACE_METADATA_ENABLED: "true",
  PRIVATE_SPACE_PROJECTS_ENABLED: "true", PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true",
  PRIVATE_SPACE_SERVICE_READS_ENABLED: "true",
} as Env;

async function call(path = base, token = fixtureKey, overrides = env, method = "GET", principal?: Principal) {
  const headers = new Headers({ origin, "cf-connecting-ip": "198.51.100.71" });
  if (token) headers.set("authorization", "Bearer " + token);
  const request = new Request(origin + path, { method, headers });
  if (principal) rememberPrincipal(request, principal);
  return worker.fetch(request, overrides);
}

describe("synthetic read-only space service API", () => {
  const system = vi.fn(), sql = vi.fn();
  beforeEach(() => {
    resetIsolationCheckForTests();
    system.mockReset(); sql.mockReset();
    vi.spyOn(database, "getSystemSql").mockReturnValue(system as unknown as database.Sql);
    vi.spyOn(database, "getSql").mockReturnValue(sql as unknown as database.Sql);
  });
  afterEach(() => { resetIsolationCheckForTests(); vi.restoreAllMocks(); });
  const valid = { account_id: account, space_id: spaceId, credential_id: credentialId, principal_id: principalId };
  const authorize = () => system.mockResolvedValueOnce([{ bypass: false, migrated: true, protected: true }]).mockResolvedValueOnce([valid]);

  it("defaults off and needs every closed rehearsal/authentication switch", async () => {
    for (const flag of ["PRIVATE_SPACE_SERVICE_READS_ENABLED", "PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED",
      "PRIVATE_SPACE_METADATA_ENABLED", "PRIVATE_SPACE_PROJECTS_ENABLED", "PRIVATE_SPACE_NATIVE_TICKETS_ENABLED",
      "ACCOUNTS_ENABLED", "AUTH_SECRET"] as const) {
      const result = await call(base, fixtureKey, { ...env, [flag]: undefined });
      expect(result.status, flag).toBe(503);
    }
    expect(system).not.toHaveBeenCalled(); expect(sql).not.toHaveBeenCalled();
  });
  it("never accepts an ordinary key or remembered owner/human/MCP identity", async () => {
    for (const principal of [{ kind:"owner",via:"admin" }, { kind:"token",account }, { kind:"mcp",account,agent:"dot",capabilities:["read","write","super_admin"] },
      { kind:"session",account,sessionId:"fixture",userId:"fixture",email:"person@example.test",name:"Fixture",role:"owner",accounts:[{id:account,name:"Fixture",role:"owner"}] }] as Principal[]) {
      expect((await call(base,"",env,"GET",principal)).status).toBe(401);
    }
    expect((await call(base,"generic-board-key")).status).toBe(401);
    expect((await call(base,"pm_mcp_"+"b".repeat(64))).status).toBe(401);
    expect(system).not.toHaveBeenCalled(); expect(sql).not.toHaveBeenCalled();
    // Service prefix cannot fall back even in ordinary owner-mode, or access
    // an existing human v2 route. Closed fence otherwise denies legacy paths.
    expect((await call("/api/tickets",fixtureKey,{...env,ACCOUNTS_ENABLED:undefined,PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:undefined})).status).toBe(401);
    expect((await call(`/api/v2/accounts/${account}/spaces/${spaceId}`)).status).toBe(401);
    expect((await call("/api/mcp",fixtureKey,{...env,PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:undefined,MCP_ENABLED:"true"},"POST")).status).toBe(401);
    expect(system).not.toHaveBeenCalled(); expect(sql).not.toHaveBeenCalled();
  });
  it("uses verified account/space/credential scope and a distinct DB role, not submitted labels", async () => {
    authorize();
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      expect(parts.join("?")).toContain("pm_space_service_project_rows");
      expect(currentAccount()).toBe(account);
      expect(args).toEqual([account,spaceId,credentialId,2,0]);
      return Promise.resolve([{id:"visible",name:"Example",state:"active",progress:0.5,updated_at:null,raw:"not returned"},
        {id:"second",name:"Second",state:"active",progress:null,updated_at:null}]);
    });
    const result=await call(base+"?limit=1");
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.json()).toEqual({projects:[{id:"visible",name:"Example",state:"active",progress:0.5,updatedAt:null}],nextOffset:1});
    expect(system.mock.calls[1]?.[1]).toBe(await hashBoardToken(fixtureKey));
    expect(database.getSql).toHaveBeenCalledWith(env.DATABASE_URL,{kind:"service",spaceId,credentialId});
  });
  it("denies unknown, revoked, expired/missing grant, and cross-account/space keys without account queries", async () => {
    system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:true}]).mockResolvedValueOnce([]);
    expect((await call()).status).toBe(401);
    system.mockResolvedValueOnce([valid]);
    expect((await call(base.replace(account,foreignAccount))).status).toBe(404);
    system.mockResolvedValueOnce([valid]);
    expect((await call(base.replace(spaceId,foreignAccount))).status).toBe(404);
    expect(sql).not.toHaveBeenCalled();
  });
  it("rechecks grant in the actual DB reader and admits no writes or unreviewed routes", async () => {
    authorize();
    sql.mockImplementationOnce((parts: TemplateStringsArray, ...args: unknown[]) => {
      expect(parts.join("?")).toContain("pm_space_service_ticket_rows");
      expect(args).toEqual([account,spaceId,credentialId,"project",51,0]);
      return Promise.resolve([]); // revocation/mapping change after resolver
    });
    expect((await call(base+"/project/tickets")).status).toBe(404);
    expect((await call(base+"/project/tickets",fixtureKey,env,"PATCH")).status).toBe(503);
    expect((await call(base+"/project/comments")).status).toBe(503);
    expect(sql).toHaveBeenCalledOnce();
  });
  it("fails shut before lookup if the comprehensive database drift guard denies", async () => {
    system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:false}]);
    expect((await call()).status).toBe(503);
    expect(system).toHaveBeenCalledOnce(); expect(sql).not.toHaveBeenCalled();
  });
});

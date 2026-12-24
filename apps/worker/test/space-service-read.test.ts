import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashBoardToken } from "@pm/core";
import { currentAccount } from "../src/account-scope.ts";
import { rememberPrincipal, resetIsolationCheckForTests, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import * as official from "../src/accounts/official-space-key.ts";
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
const rpcPath = base.replace("/projects","/mcp");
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
  it("official plugin key never falls through to legacy hash lookup; default-off and non-loopback fail closed",async()=>{
    const key="pm_space_service_plugin_"+"c".repeat(64);
    expect((await call(base,key)).status).toBe(401);
    expect((await call(base,key,{...env,PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED:"true",DATABASE_URL:"postgres://remote.example.test/fixture"})).status).toBe(401);
    expect((await call("/api/tickets",key,{...env,ACCOUNTS_ENABLED:undefined,PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:undefined})).status).toBe(401);
    expect((await call("/api/mcp",key,{...env,PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:undefined,MCP_ENABLED:"true"},"POST")).status).toBe(401);
    expect(system).not.toHaveBeenCalled();expect(sql).not.toHaveBeenCalled();
  });
  it("official key uses independent verified binding and restricted reader without legacy hash or fallback",async()=>{
    const key="pm_space_service_plugin_"+"c".repeat(64),pluginKeyId="official-key-fixture";
    const flags={...env,AUTH_SECRET:"fixture-only-long-placeholder-not-a-real-secret",PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED:"true"};
    system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:true}]);
    const resolve=vi.spyOn(official,"resolveOfficialSpaceKey").mockResolvedValueOnce({account,spaceId,principalId,pluginKeyId});
    sql.mockImplementationOnce((parts:TemplateStringsArray,...args:unknown[])=>{
      expect(parts.join("?")).toContain("pm_space_plugin_project_rows");expect(args).toEqual([account,spaceId,pluginKeyId,51,0]);
      return Promise.resolve([{id:"visible",name:"Example",state:null,progress:null,updated_at:null}]);
    });
    const result=await call(base,key,flags);expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({projects:[{id:"visible"}]});
    expect(database.getSql).toHaveBeenCalledWith(env.DATABASE_URL,{kind:"plugin",spaceId,pluginKeyId});
    resolve.mockResolvedValueOnce(null);
    expect((await call(base,key,flags)).status).toBe(401);
    expect(system).toHaveBeenCalledTimes(1); // guard only; no legacy token query
    expect(sql).toHaveBeenCalledOnce();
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

  async function rpc(method:string,params?:object, options:{path?:string;flags?:Env;token?:string;origin?:string;raw?:string}={}) {
    const flags=options.flags??{...env,PRIVATE_SPACE_SERVICE_MCP_ENABLED:"true"};
    return worker.fetch(new Request(origin+(options.path??rpcPath),{
      method:"POST",headers:{origin:options.origin??origin,authorization:"Bearer "+(options.token??fixtureKey),
        accept:"application/json, text/event-stream","content-type":"application/json","mcp-protocol-version":"2025-11-25"},
      body:options.raw??JSON.stringify({jsonrpc:"2.0",id:1,method,params}),
    }),flags);
  }
  it("scope MCP is default-off, loopback-only, origin checked, and rejects other credentials before SQL",async()=>{
    expect((await rpc("tools/list",{}, {flags:env})).status).toBe(404);
    expect((await rpc("tools/list",{}, {flags:{...env,PRIVATE_SPACE_SERVICE_MCP_ENABLED:"true",DATABASE_URL:"postgres://remote.example.test/fixture"}})).status).toBe(404);
    expect((await rpc("tools/list",{}, {origin:"https://untrusted.example.test"})).status).toBe(403);
    expect((await rpc("tools/list",{}, {token:"generic-board-key"})).status).toBe(401);
    expect(system).not.toHaveBeenCalled();expect(sql).not.toHaveBeenCalled();
  });
  it("MCP initialize and list advertise exactly two isolated read-only tools, not generic endpoints",async()=>{
    authorize();
    const initialized=await rpc("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"fixture",version:"1"}});
    expect(initialized.status).toBe(200);
    expect(await initialized.json()).toMatchObject({result:{serverInfo:{name:"projects-space-rehearsal"}}});
    system.mockResolvedValueOnce([valid]);
    const list=await rpc("tools/list",{});expect(list.status).toBe(200);
    const result=await list.json() as {result:{tools:{name:string;annotations:{readOnlyHint:boolean}}[]}};
    expect(result.result.tools.map(t=>t.name)).toEqual(["space_list_projects","space_list_native_tickets"]);
    expect(result.result.tools.every(t=>t.annotations.readOnlyHint)).toBe(true);
    expect(list.headers.get("cache-control")).toBe("private, no-store");
    expect(sql).not.toHaveBeenCalled();
  });
  it("MCP forbids generic tools, arbitrary scope selectors, malformed pagination, and cross-space keys",async()=>{
    authorize();
    const generic=await rpc("tools/call",{name:"projects_call_endpoint",arguments:{path:"/api/issues"}});
    expect(await generic.json()).toMatchObject({error:{code:-32602}});
    for(const args of [{spaceId:foreignAccount},{accountId:foreignAccount},{limit:101},{offset:null},{limit:"2"},{offset:-1}]){
      system.mockResolvedValueOnce([valid]);
      const invalid=await rpc("tools/call",{name:"space_list_projects",arguments:args});
      expect(await invalid.json()).toMatchObject({result:{isError:true,content:[{text:"Invalid tool arguments"}]}});
    }
    system.mockResolvedValueOnce([valid]);
    expect((await rpc("tools/list",{}, {path:rpcPath.replace(spaceId,foreignAccount)})).status).toBe(404);
    system.mockResolvedValueOnce([valid]);
    const batch=await rpc("tools/list",{}, {raw:'[{"jsonrpc":"2.0","id":1,"method":"tools/list"}]'});
    expect(batch.status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });
  it("MCP invokes the same restricted reader, yields narrow summaries, and rechecks revocation before data",async()=>{
    authorize();
    sql.mockImplementationOnce((parts:TemplateStringsArray,...args:unknown[])=>{
      expect(parts.join("?")).toContain("pm_space_service_project_rows");expect(currentAccount()).toBe(account);
      expect(args).toEqual([account,spaceId,credentialId,2,0]);
      return Promise.resolve([{id:"visible",name:"Example",progress:null,state:null,updated_at:null,secret:"redacted"}]);
    });
    const projects=await rpc("tools/call",{name:"space_list_projects",arguments:{limit:1}});
    const output=await projects.json() as {result:{content:{text:string}[]}};
    expect(JSON.parse(output.result.content[0]!.text)).toEqual({projects:[{id:"visible",name:"Example",state:null,progress:null,updatedAt:null}],nextOffset:null});
    expect(database.getSql).toHaveBeenCalledWith(env.DATABASE_URL,{kind:"service",spaceId,credentialId});
    system.mockResolvedValueOnce([valid]);
    sql.mockImplementationOnce((parts:TemplateStringsArray,...args:unknown[])=>{
      expect(parts.join("?")).toContain("pm_space_service_ticket_rows");expect(args).toEqual([account,spaceId,credentialId,"project",51,0]);
      return Promise.resolve([]);
    });
    const revoked=await rpc("tools/call",{name:"space_list_native_tickets",arguments:{projectId:"project"}});
    expect(await revoked.json()).toMatchObject({result:{isError:true,content:[{text:"Not found"}]}});
    system.mockResolvedValueOnce([]);
    expect((await rpc("tools/list",{})).status).toBe(401);
    expect(sql).toHaveBeenCalledTimes(2);
  });
  it("fails shut before lookup if the comprehensive database drift guard denies", async () => {
    system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:false}]);
    expect((await call()).status).toBe(503);
    expect(system).toHaveBeenCalledOnce(); expect(sql).not.toHaveBeenCalled();
  });
});

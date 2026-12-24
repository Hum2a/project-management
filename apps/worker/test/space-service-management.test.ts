import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashBoardToken } from "@pm/core";
import { currentAccount } from "../src/account-scope.ts";
import { rememberPrincipal, resetIsolationCheckForTests, type Principal } from "../src/accounts/session.ts";
import * as database from "../src/db.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";

const origin="https://projects.example.test", account="00000000-0000-4000-8000-000000000100",
  space="00000000-0000-4000-8000-000000000101", p="00000000-0000-4000-8000-000000000102",
  key="00000000-0000-4000-8000-000000000103", other="00000000-0000-4000-8000-000000000104";
const owner: Principal={kind:"session",account,sessionId:"fixture-owner",userId:"fixture-user",email:"fixture@example.test",name:"Fixture",role:"owner",accounts:[{id:account,name:"Fixture",role:"owner"}]};
const flags={DATABASE_URL:"postgres://localhost/fixture",SITE_ORIGIN:origin,ACCOUNTS_ENABLED:"true",AUTH_SECRET:"fixture-only-placeholder-long-enough",
  PRIVATE_SPACE_METADATA_ENABLED:"true",PRIVATE_SPACE_PROJECTS_ENABLED:"true",PRIVATE_SPACE_NATIVE_TICKETS_ENABLED:"true",
  PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:"true",PRIVATE_SPACE_SERVICE_READS_ENABLED:"true",PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED:"true"} as Env;
const base=`/api/v2/accounts/${account}/spaces/${space}/service`;
async function call(path: string, method="GET", body?:unknown, principal:Principal=owner, env=flags, requestOrigin=origin, bearer?:string){
  const headers=new Headers({"content-type":"application/json",origin:requestOrigin,"cf-connecting-ip":"198.51.100.82"});
  if(bearer)headers.set("authorization","Bearer "+bearer);
  const req=new Request(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  rememberPrincipal(req,principal);
  return worker.fetch(req,env);
}
const credential={id:key,principalId:p,createdAt:"2026-12-24T10:00:00Z",createdBy:"fixture-user",expiresAt:"2026-12-31T10:00:00Z",revokedAt:null};

describe("isolated owner-only service lifecycle",()=>{
  const system=vi.fn(),sql=vi.fn();
  beforeEach(()=>{resetIsolationCheckForTests();system.mockReset();sql.mockReset();vi.spyOn(database,"getSystemSql").mockReturnValue(system as unknown as database.Sql);vi.spyOn(database,"getSql").mockReturnValue(sql as unknown as database.Sql);});
  afterEach(()=>{resetIsolationCheckForTests();vi.restoreAllMocks();});
  const safe=()=>system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:true}]);

  it("cannot provision on a remote database, with any flag off, or with non-owner/cross-account/key/synthetic sessions",async()=>{
    const path=base+"/credentials",body={principalId:p,expiresInDays:7};
    expect((await call(path,"POST",body,owner,{...flags,DATABASE_URL:"postgres://remote.example.test/fixture"})).status).toBe(503);
    expect((await call(path,"POST",body,owner,{...flags,PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED:undefined})).status).toBe(503);
    expect((await call(path,"POST",body,owner,{...flags,PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:undefined})).status).toBe(503);
    expect((await call(path,"POST",body,{...owner,role:"admin"})).status).toBe(403);
    expect((await call(path,"POST",body,{...owner,sessionId:"mcp"})).status).toBe(401);
    expect((await call(path,"POST",body,{kind:"owner",via:"admin"})).status).toBe(401);
    expect((await call(path,"POST",body,owner,flags,origin,"generic-board-key")).status).toBe(401);
    expect((await call(path.replace(account,other),"POST",body)).status).toBe(404);
    expect((await call(path,"POST",body,owner,flags,"https://other.example.test")).status).toBe(403);
    expect(system).not.toHaveBeenCalled();expect(sql).not.toHaveBeenCalled();
  });

  it("generates a synthetic token only after an explicit owner issue/rotate and returns redacted metadata once",async()=>{
    safe();
    sql.mockImplementationOnce((parts:TemplateStringsArray,...args:unknown[])=>{
      expect(parts.join("?")).toContain("pm_space_manage_service");expect(currentAccount()).toBe(account);
      expect(args.slice(0,7)).toEqual([account,space,owner.userId,"issue-key",p,null,null]);
      expect(args.slice(8)).toEqual([7,null]);
      return Promise.resolve([{result:{credential:{...credential,token_hash:"not-a-returned-field"},evil:"not-a-returned-field"}}]);
    });
    const result=await call(base+"/credentials","POST",{principalId:p,expiresInDays:7});
    expect(result.status).toBe(201);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    const issued=await result.json() as {credential:Record<string,unknown>;token:string};
    expect(issued.credential).toEqual(credential);
    expect(/^pm_space_service_[a-f0-9]{64}$/.test(issued.token)).toBe(true);
    expect(sql.mock.calls[0]?.[8]).toBe(await hashBoardToken(issued.token));
    expect(JSON.stringify(sql.mock.calls[0]).includes(issued.token)).toBe(false);
    sql.mockResolvedValueOnce([{result:{credential}}]);
    const rotated=await call(base+"/credentials/"+key+"/rotate","POST",{expiresInDays:7});
    expect(rotated.status).toBe(201);
    const fresh=await rotated.json() as {token:string};
    expect(fresh.token===issued.token).toBe(false);
  });

  it("rejects malformed or broadened inputs and never returns raw verifier fields from list",async()=>{
    safe();
    expect((await call(base+"/credentials","POST",{principalId:[p],expiresInDays:7})).status).toBe(404);
    expect((await call(base+"/credentials","POST",{principalId:p,expiresInDays:91})).status).toBe(400);
    expect((await call(base+"/credentials","POST",{principalId:p,expiresInDays:7,capabilities:["write"]})).status).toBe(400);
    expect((await call(base+"/grants/"+p,"PUT",{capabilities:["write"]})).status).toBe(400);
    expect((await call(base+"/principals","POST",{agentKey:"humza",label:"Owner"})).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
    sql.mockResolvedValueOnce([{result:{principals:[{id:p,agentKey:"dot",label:"Synthetic",token_hash:"hidden"}],grants:[{principalId:p,capabilities:["read"],token:"hidden"}],credentials:[{...credential,token_hash:"hidden"}],audit:[{id:key,action:"space.service.key.issue",target:key,detail:{token:"hidden"}}],nextOffset:null,token:"hidden"}}]);
    const listed=await call(base+"/manage");expect(listed.status).toBe(200);
    expect(JSON.stringify(await listed.json()).includes("hidden")).toBe(false);
  });

  it("fails shut if guard denies or DB rejects owner/grant; no token returned",async()=>{
    system.mockResolvedValueOnce([{bypass:false,migrated:true,protected:false}]);
    expect((await call(base+"/credentials","POST",{principalId:p,expiresInDays:7})).status).toBe(503);
    expect(sql).not.toHaveBeenCalled();
    resetIsolationCheckForTests();safe();sql.mockResolvedValueOnce([{result:null}]);
    const denied=await call(base+"/credentials","POST",{principalId:p,expiresInDays:7});
    expect(denied.status).toBe(404);expect(Object.hasOwn(await denied.json(),"token")).toBe(false);
  });
});

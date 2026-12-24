import { describe, expect, it } from "vitest";
import { memoryAdapter } from "better-auth/adapters/memory";
import { betterAuth } from "better-auth";
import { officialSpaceKeyOptions,OFFICIAL_SPACE_KEY_CONFIG } from "../src/accounts/official-space-key.ts";
import { pluginConfig, syntheticPluginAdapter } from "./fixtures/space-api-key-plugin.ts";
import worker from "../src/index.ts";

const scope={account:"company-a",spaceId:"same-space-id",principalId:"agent-a",credentialId:"credential-a",ownerReference:"owner-fixture"};
describe("official Better Auth v1.7.30 API key isolated synthetic compatibility",()=>{
  it("the actual plugin-only config serializes absent metadata without arbitrary authority fields",async()=>{
    const db={user:[],session:[],account:[],verification:[],apikey:[] as Record<string,unknown>[]};
    const auth=betterAuth(await officialSpaceKeyOptions(memoryAdapter(db),"synthetic-only-fixture-not-real-secret","https://synthetic.example.test"));
    await auth.api.createApiKey({body:{configId:OFFICIAL_SPACE_KEY_CONFIG,userId:"synthetic-owner",name:"Synthetic",expiresIn:86400,permissions:{space:["read"]}}});
    const row=db.apikey[0];
    expect(row!==undefined).toBe(true);
    expect(row?.metadata===null||row?.metadata==="null").toBe(true);
    expect(row?.permissions).toBe('{"space":["read"]}');
    expect(row?.prefix).toBe("pm_space_service_plugin_");
    expect(row?.configId).toBe(OFFICIAL_SPACE_KEY_CONFIG);
  });
  it("accepts the caller's fixed synthetic ID only for the dedicated official key model",async()=>{
    const db={user:[],session:[],account:[],verification:[],apikey:[] as Record<string,unknown>[]};
    const id=crypto.randomUUID();
    const auth=betterAuth(await officialSpaceKeyOptions(memoryAdapter(db),"synthetic-only-fixture-not-real-secret","https://synthetic.example.test",id));
    const created=await auth.api.createApiKey({body:{configId:OFFICIAL_SPACE_KEY_CONFIG,userId:"synthetic-owner",expiresIn:86400,permissions:{space:["read"]}}});
    expect(created.id).toBe(id);
    expect(db.apikey[0]?.id).toBe(id);
    expect(db.session).toHaveLength(0);
  });
  it("verifies possession without a session; key ID binding intersects current space grant, never reference or caller scope",async()=>{
    const db={ user:[],session:[],account:[],verification:[],apikey:[] as Record<string,unknown>[] };
    let binding:{keyId:string;account:string;spaceId:string;principalId:string;credentialId:string;ownerReference:string;active:boolean;capabilities:string[]}|null=null;
    const instance=syntheticPluginAdapter(memoryAdapter(db),async()=>binding);
    const minted=await instance.issue(scope.ownerReference,"synthetic");
    expect(minted.key.startsWith("pm_space_service_")).toBe(true);
    expect(db.apikey).toHaveLength(1);
    expect(db.apikey[0]?.key===minted.key).toBe(false);
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"read")).toBeNull(); // valid plugin key, no binding
    binding={...scope,keyId:minted.id,active:true,capabilities:["read"]};
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"read")).toEqual(scope);
    expect(await instance.resolve(minted.key,"company-b",scope.spaceId,"read")).toBeNull(); // same-looking ID
    expect(await instance.resolve(minted.key,scope.account,"other-space","read")).toBeNull();
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"write")).toBeNull();
    const session=await instance.auth.api.getSession({headers:new Headers({"x-api-key":minted.key,authorization:"Bearer "+minted.key})});
    expect(session).toBeNull();expect(db.session).toHaveLength(0);
    binding={...binding,active:false};
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"read")).toBeNull(); // app grant revoked independently
    binding={...binding,active:true,capabilities:["write"]};
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"read")).toBeNull();
    binding={...binding,capabilities:["read"]};
    const another=await instance.issue(scope.ownerReference,"other synthetic");
    expect(await instance.resolve(another.key,scope.account,scope.spaceId,"read")).toBeNull(); // same owner != same binding
    const noRead=await instance.auth.api.createApiKey({body:{configId:pluginConfig,userId:scope.ownerReference,name:"no read",expiresIn:86400,permissions:{space:["write"]}}});
    binding={...binding,keyId:noRead.id};
    expect(await instance.resolve(noRead.key,scope.account,scope.spaceId,"read")).toBeNull();
    binding={...binding,keyId:another.id};
    expect(await instance.resolve(another.key,scope.account,scope.spaceId,"read")).toEqual(scope);
    const row=db.apikey.find(key=>key.id===another.id);
    if(!row)throw Error("Synthetic verifier missing");
    row.expiresAt=new Date(Date.now()-1000);
    expect(await instance.resolve(another.key,scope.account,scope.spaceId,"read")).toBeNull();
    binding={...binding,keyId:minted.id};
    await instance.auth.api.updateApiKey({body:{configId:pluginConfig,keyId:minted.id,userId:scope.ownerReference,enabled:false}});
    expect(await instance.resolve(minted.key,scope.account,scope.spaceId,"read")).toBeNull();
    // The existing Worker has no plugin routes or plugin verifier installed.
    const res=await worker.fetch(new Request("https://projects.example.test/api/tickets",{headers:{authorization:"Bearer "+another.key}}),{});
    expect(res.status).toBe(401);
  });
});

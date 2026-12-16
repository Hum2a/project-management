import { it, expect, describe, afterAll, beforeEach } from "vitest";
import pg from "pg";
import worker from "../src/index.ts";

// Model independent clients behind the edge. Keep the actual IP limiter enabled.
let fixtureClient = 0;
beforeEach(() => { fixtureClient++; });
const origin = "https://test.invalid";
const deliveries = new Map<string,string>();
const runtime = process.env.PM_TEST_RUNTIME;
const operator = process.env.PM_TEST_OPERATOR;
const env = {
  PRIVATE_SPACES_ENABLED:"true",
  PRIVATE_ORIGIN: origin,
  PRIVATE_AUTH_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  PRIVATE_DATABASE_URL: runtime,
  PRIVATE_MAIL: { async deliver(email: string, code: string) { deliveries.set(email,code); } },
};
const local = (value?: string) => value && ["localhost","127.0.0.1"].includes(new URL(value).hostname);
const sql = new pg.Pool({ connectionString: operator });
afterAll(() => sql.end());
const request = (path: string, cookie = "", body?: unknown, extra = {}) =>
  worker.fetch(new Request(origin + "/api/v2/" + path,{
    headers: { "cf-connecting-ip":"192.0.2."+fixtureClient, origin, "content-type":"application/json", ...(cookie ? {cookie} : {}), ...extra },
    method: body ? "POST" : "GET", body: JSON.stringify(body),
  }),env as never);
const ok = async (path: string, cookie: string, body?: unknown, extra = {}) => {
  const response = await request(path,cookie,body,extra);
  expect(response.status,path).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.has("access-control-allow-origin")).toBe(false);
  return response.json();
};
async function login(email: string) {
  await ok("auth/code","",{email});
  const code = deliveries.get(email);
  expect(code).toBeTruthy();
  const response = await request("auth/verify","",{email,code});
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ok:true});
  const cookie = response.headers.get("set-cookie")!;
  expect(cookie).toMatch(/httponly/i);
  expect(cookie).toMatch(/secure/i);
  expect(cookie).toMatch(/samesite=strict/i);
  return cookie.split(";")[0]!;
}
async function company() {
  const email = crypto.randomUUID()+"@example.invalid";
  const id = (await sql.query("insert into companies(name) values('Fixture') returning id")).rows[0].id;
  await sql.query("insert into invitations(company,email,role) values($1,$2,'owner')",[id,email]);
  const owner = await login(email);
  const me = await ok("me",owner);
  const invite = me.invitations[0].id;
  await ok("accept",owner,{invite});
  expect((await request("accept",owner,{invite})).status).toBe(404);
  const account = "accounts/"+id+"/";
  const space = (await ok(account+"spaces",owner,{name:"Same"})).id;
  return { id, space, owner, account, person: me.who, path:account+"spaces/"+space+"/" };
}

describe.skipIf(!local(runtime) || !local(operator))("isolated v2 through Worker.fetch", () => {
  it("uses verified sessions and intersects active space grants with each key", async () => {
    const a = await company();
    const b = await company();
    const create = { title:"Same",body:"Alpha" };
    await ok(a.path+"records",a.owner,create);
    await ok(b.path+"records",b.owner,{...create,body:"Beta"});
    expect(JSON.stringify(await ok(a.path+"records",a.owner))).not.toContain("Beta");
    expect((await request(b.path+"records",a.owner)).status).toBe(404);
    expect((await request(a.path+"records",a.owner,create,{origin:"https://other.invalid"})).status).toBe(403);
    expect((await request(a.account+"remove",a.owner,{person:a.person})).status).toBe(403);
    const agent = (await ok(a.account+"agents",a.owner,{name:"Test"})).id;
    const issue = (action: string) => ok(a.account+"keys",a.owner,{agent,environment:"test",task:"qa",grants:[{space:a.space,action}]});
    const read = await issue("read");
    const write = await issue("write");
    const bearer = (k: {secret:string}) => ({ authorization: "Bearer "+k.secret });
    expect((await ok(a.path+"records","",undefined,bearer(read))).records).toHaveLength(1);
    expect((await request(a.path+"records","",create,bearer(read))).status).toBe(403);
    await ok(a.path+"records","",create,bearer(write));
    expect((await request(a.path+"records","",undefined,bearer(write))).status).toBe(403);
    expect((await request(b.path+"records","",undefined,bearer(read))).status).toBe(404);
    expect((await request(a.path+"records",a.owner,undefined,bearer(read))).status).toBe(401);
    const next = await ok(a.account+"rotate",a.owner,{agent,key:read.id});
    await ok(a.path+"records","",undefined,bearer(next));
    await ok(a.account+"revoke",a.owner,{key:read.id});
    expect((await request(a.path+"records","",undefined,bearer(read))).status).toBe(404);
    await ok(a.account+"ungrant",a.owner,{agent,space:a.space});
    expect((await request(a.path+"records","",undefined,bearer(next))).status).toBe(404);
    await ok("auth/logout",a.owner,{});
    expect((await request("me",a.owner)).status).toBe(401);
  },30000);
});

describe.skipIf(!local(runtime) || !local(operator))("session and membership lifecycle", () => {
  it("requires a live invitation or membership, prevents key management bypass and rechecks removal", async () => {
    const a = await company();
    const address = crypto.randomUUID()+"@example.invalid";
    await ok("auth/code","",{email:address});
    expect(deliveries.has(address)).toBe(false);
    const invite = await ok(a.account+"invite",a.owner,{email:address,role:"member"});
    const person = await login(address);
    expect((await request("auth/api-key/create",person,{})).status).toBe(404);
    expect((await request("accept",a.owner,{invite:invite.id})).status).toBe(404);
    await ok("accept",person,{invite:invite.id});
    const member = (await ok("me",person)).who;
    expect((await request(a.path+"records",person)).status).toBe(404);
    const grant = (role: string) => ok(a.account+"membership",a.owner,{person:member,role,space:a.space});
    await grant("reader");
    await ok(a.path+"records",person);
    expect((await request(a.path+"records",person,{title:"x",body:"y"})).status).toBe(403);
    await grant("editor");
    await ok(a.path+"records",person,{title:"x",body:"y"});
    await ok(a.account+"remove",a.owner,{person:member});
    expect((await request(a.path+"records",person)).status).toBe(404);
    await sql.query('update "session" set "expiresAt"=now() where "userId"=$1',[member]);
    expect((await request("me",person)).status).toBe(401);
  },30000);
  it("forces row security on a reused connection and refuses the migration role", async () => {
    const a = await company();
    await ok(a.path+"records",a.owner,{ title:"Same",body:"Alpha" });
    const client = new pg.Client(runtime);
    await client.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)",[a.id,a.space]);
      expect((await client.query("select * from records")).rowCount).toBe(1);
      await client.query("rollback");
      expect((await client.query("select * from records")).rowCount).toBe(0);
    } finally { await client.end(); }
    const res = await worker.fetch(new Request(origin+"/api/v2/me"),{...env,PRIVATE_DATABASE_URL:operator} as never);
    expect(res.status).toBe(503);
  },30000);
});

describe.skipIf(!local(runtime) || !local(operator))("derived surfaces", () => {
  it("isolates search, joins, downloads, recipients, exports, explicit publications and proposal intake", async () => {
    const a = await company();
    const b = await company();
    const put = (tenant: typeof a) => ok(tenant.path+"records",tenant.owner,{kind:"attachment",title:"Same",body:tenant.id});
    const one = await put(a);
    const two = await put(b);
    for (const suffix of ["search?q=Same","export","records"]) {
      const value = await ok(a.path+suffix,a.owner);
      expect(value.records.map((item:{body:string})=>item.body)).toEqual([a.id]);
    }
    expect((await ok(a.path+"counts",a.owner)).groups).toEqual([{kind:"attachment",count:1}]);
    expect((await ok(a.path+"download?id="+one.id,a.owner)).body).toBe(a.id);
    for (const suffix of ["detail","download"]) {
      expect((await request(a.path+suffix+"?id="+two.id,a.owner)).status).toBe(404);
    }
    expect((await request(a.path+"links",a.owner,{from:one.id,to:two.id})).status).toBe(404);
    expect((await request(a.path+"records",a.owner,{kind:"ping",recipient:"human:"+b.person,title:"x",body:"x"})).status).toBe(404);
    const published = await ok(a.path+"publish",a.owner,{id:one.id,approved:true,summary:"Reviewed"});
    const projection = await ok("published","");
    expect(projection.items).toContainEqual({slug:published.slug,summary:"Reviewed"});
    expect(JSON.stringify(projection)).not.toContain(a.id);
    await ok(a.path+"withdraw",a.owner,{id:one.id});
    expect(JSON.stringify(await ok("published",""))).not.toContain(published.slug);
    const agent = (await ok(a.account+"agents",a.owner,{name:"Limited"})).id;
    const key = await ok(a.account+"keys",a.owner,{agent,environment:"local",task:"qa",
      grants:["queue","propose"].map(action=>({space:a.space,action}))});
    const headers = {authorization:"Bearer "+key.secret};
    const item = await ok(a.path+"queue",a.owner,{approved:true,title:"Test",body:"Synthetic only"});
    expect((await ok(a.path+"queue","",undefined,headers)).items).toHaveLength(1);
    await ok(a.path+"proposals","",{parent:item.id,title:"Idea",body:"Private"},headers);
    expect((await ok(a.path+"proposals",a.owner)).items).toHaveLength(1);
    for (const suffix of ["records","export","proposals","receipts","download?id="+one.id]) {
      expect((await request(a.path+suffix,"",undefined,headers)).status).toBe(403);
    }
    await ok(a.account+"disable",a.owner,{agent});
    expect((await request(a.path+"queue","",undefined,headers)).status).toBe(404);
  },30000);

  it.skipIf(!local(process.env.PM_TEST_IMPORT))("rehearses quarantine, repeated IDs, idempotence and failed-batch rollback", async () => {
    const { backfill } = await import("../src/private/backfill.ts");
    const client = new pg.Client(process.env.PM_TEST_IMPORT);
    await client.connect();
    try {
      const a = await company();
      const b = await company();
      const mapped = (t: typeof a) => ({ kind:"issue",created:"2024-01-01T00:00:00.000Z",upstream:t.id,company:t.id,space:t.space,id:"same",title:"Same",body:t.id,source:"example",disposition:"approved" as const });
      for (const t of [a,b]) {
        const row = mapped(t);
        await sql.query("insert into import_sources values($1,$2,'example',$3,true)",[t.id,t.space,t.id]);
        const dry = await backfill(client,t.id,t.space,"example",[row,{...row,id:"unknown",space:undefined},{...row,id:"excluded",disposition:"exclude"}]);
        expect(dry).toMatchObject({eligible:1,unclassified:1,excluded:1,inserted:0});
        expect((await backfill(client,t.id,t.space,"example",[row],true)).inserted).toBe(1);
        expect((await backfill(client,t.id,t.space,"example",[row],true))).toMatchObject({inserted:0,matched:1});
        await expect(backfill(client,t.id,t.space,"example",[{...row,id:"second"},{...row,body:"conflict"}],true)).rejects.toThrow("rolled back");
        expect((await ok(t.path+"records",t.owner)).records).toEqual([expect.objectContaining({body:t.id})]);
      }
    } finally { await client.end(); }
  },30000);
});

it.skipIf(!local(runtime) || !local(operator))("binds signed delivery, replay and live requests to the approved installation", async () => {
  const { hmacSha256Hex } = await import("@pm/core");
  const { vi } = await import("vitest");
  const a = await company();
  const b = await company();
  const id = crypto.randomUUID();
  const scope = "example/"+id;
  const binding = "GH_"+id.replaceAll("-","").toUpperCase();
  const mapping = { id, company:a.id, space:a.space, scope, binding, provider:"github", upstream:"123" };
  const localEnv = { ...env, PRIVATE_SOURCES:JSON.stringify([mapping]),
    ["PRIVATE_TOKEN_"+binding]:crypto.randomUUID(), ["PRIVATE_HOOK_"+binding]:crypto.randomUUID() };
  const client = await sql.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)",[a.id,a.space]);
    await client.query("insert into connections values($1,$2,$3,'github',$4,$5,true)",[a.id,a.space,id,scope,binding]);
    await client.query("commit");
  } finally { client.release(); }
  const call = (path: string, payload: unknown, headers: Record<string,string>) => worker.fetch(new Request(origin+"/api/v2/"+path,{
    method:"POST",headers: {origin,"content-type":"application/json",...headers},body: JSON.stringify(payload),
  }),localEnv as never);
  const hook = "hooks/"+a.id+"/"+a.space+"/"+id;
  const event = { repository:{id:123,full_name:scope},issue:{number:12} };
  const signature = { "x-hub-signature-256": "sha256="+await hmacSha256Hex(localEnv["PRIVATE_HOOK_"+binding],JSON.stringify(event)) };
  expect((await call(hook,event,{})).status).toBe(404);
  expect((await call(hook.replace(a.space,b.space),event,signature)).status).toBe(404);
  for (let n=0;n<2;n++) expect((await call(hook,event,signature)).status).toBe(200);
  const receipts = (await ok(a.path+"receipts",a.owner)).items;
  expect(receipts).toHaveLength(1);
  expect((await ok(b.path+"receipts",b.owner)).items).toHaveLength(0);
  const send = vi.fn().mockImplementation(async (url: string) => Response.json(url.endsWith(scope) ? event.repository :
    { html_url:"https://github.com/"+scope+"/issues/12",state:"open",title:"Fixture" }));
  vi.stubGlobal("fetch",send);
  try {
    const replay = { connection:id, fingerprint:receipts[0].fingerprint };
    expect((await call(b.path+"replay",replay,{cookie:b.owner})).status).toBe(404);
    expect((await call(b.path+"source",{connection:id,external:"12"},{cookie:b.owner})).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
    expect((await call(a.path+"replay",replay,{cookie:a.owner})).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    await ok(a.path+"pause",a.owner,{connection:id});
    const restricted = new pg.Client(runtime);
    await restricted.connect();
    try {
      await restricted.query("begin");
      await restricted.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)",[a.id,a.space]);
      expect((await restricted.query("update connections set active=true where id=$1",[id])).rowCount).toBe(0);
      await expect(restricted.query("update connections set binding='other' where id=$1",[id]))
        .rejects.toMatchObject({code:"42501"});
      await restricted.query("rollback");
    } finally { await restricted.end(); }
    expect((await call(a.path+"replay",replay,{cookie:a.owner})).status).toBe(404);
    expect(send).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
},15000);

describe.skipIf(!local(runtime) || !local(operator))("delegation and revocation boundaries", () => {
  it("renews expired invitations and limits delegated admins to ordinary members", async () => {
    const a = await company();
    const email = crypto.randomUUID()+"@example.invalid";
    const invite = () => ok(a.account+"invite",a.owner,{email,role:"admin"});
    const stale = await invite();
    const admin = await login(email);
    await sql.query("update invitations set expires=now() where id=$1",[stale.id]);
    expect((await request("accept",admin,{invite:stale.id})).status).toBe(404);
    const current = await invite();
    expect(current.id).not.toBe(stale.id);
    await ok("accept",admin,{invite:current.id});
    expect((await request(a.account+"invite",a.owner,{email,role:"owner"})).status).toBe(409);
    expect((await request(a.path+"records",admin)).status).toBe(404);
    const person = (await ok("me",admin)).who;
    await ok(a.account+"membership",a.owner,{person,space:a.space,role:"admin"});
    await ok(a.path+"records",admin);
    expect((await request(a.account+"membership",admin,{person:a.person,space:a.space,role:"none"})).status).toBe(403);
    expect((await request(a.account+"keys",admin,{})).status).toBe(403);
    expect((await request(a.account+"audit",admin)).status).toBe(403);
    const address = crypto.randomUUID()+"@example.invalid";
    expect((await request(a.account+"invite",admin,{email:address,role:"owner"})).status).toBe(403);
    const invitation = await ok(a.account+"invite",admin,{email:address,role:"member"});
    const member = await login(address);
    await ok("accept",member,{invite:invitation.id});
    const grant = {person:(await ok("me",member)).who,space:a.space,role:"editor"};
    await ok(a.account+"membership",admin,grant);
    await ok(a.path+"records",member,{title:"Delegation",body:"Synthetic"});
    await ok(a.account+"membership",a.owner,{...grant,role:"admin"});
    expect((await request(a.account+"membership",admin,grant)).status).toBe(403);
    await ok(a.path+"records",a.owner);
  },30000);

  it("rechecks each space, key cutoff and disabled principal, including after rotation", async () => {
    const a = await company();
    const second = (await ok(a.account+"spaces",a.owner,{name:"Second"})).id;
    const agent = (await ok(a.account+"agents",a.owner,{name:"Runner"})).id;
    const grants = [a.space,second].map(space=>({space,action:"read"}));
    const config = {agent,grants,task:"Fixture",environment:"test"};
    const key = await ok(a.account+"keys",a.owner,config);
    const rotated = await ok(a.account+"rotate",a.owner,{agent,key:key.id});
    const read = async (space:string,secret:string) => (await request(a.account+"spaces/"+space+"/records","",
      undefined,{authorization:"Bearer "+secret})).status;
    expect(await read(second,key.secret)).toBe(200);
    const prior = await sql.query("select cutoff<=now()+interval '5 minutes' as limited from credentials where id=$1",[key.id]);
    expect(prior.rows[0].limited).toBe(true);
    await sql.query("update credentials set cutoff=now() where id=$1",[key.id]);
    expect(await read(second,key.secret)).toBe(404);
    await ok(a.account+"ungrant",a.owner,{space:a.space,agent});
    expect(await read(a.space,rotated.secret)).toBe(404);
    expect(await read(second,rotated.secret)).toBe(200);
    await ok(a.account+"disable",a.owner,{agent});
    expect(await read(second,rotated.secret)).toBe(404);
    expect((await request(a.account+"keys",a.owner,config)).status).toBe(404);
    const audit = await ok(a.account+"audit",a.owner);
    expect(audit.events.some((e:{operation:string})=>e.operation==="POST disable")).toBe(true);
    expect(JSON.stringify(audit).includes(key.secret)).toBe(false);
    const legacy = await worker.fetch(new Request(origin+"/api/issues",{headers:{authorization:"Bearer "+rotated.secret}}),env as never);
    expect(legacy.status).toBe(401);
  },30000);
});

it.skipIf(!local(runtime) || !local(operator))("verifies Linear organization, fresh signature and space on replay", async () => {
  const { hmacSha256Hex } = await import("@pm/core");
  const { vi } = await import("vitest");
  const a = await company();
  const id = crypto.randomUUID();
  const scope = "fixture-"+id;
  const binding = "LN_"+id.replaceAll("-","").toUpperCase();
  const mapping = { id, company:a.id, space:a.space, scope, binding, provider:"linear", upstream:crypto.randomUUID() };
  const secret = crypto.randomUUID();
  const localEnv = { ...env, PRIVATE_SOURCES:JSON.stringify([mapping]),
    ["PRIVATE_TOKEN_"+binding]:crypto.randomUUID(), ["PRIVATE_HOOK_"+binding]:secret };
  const client = await sql.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)",[a.id,a.space]);
    await client.query("insert into connections values($1,$2,$3,'linear',$4,$5,true)",[a.id,a.space,id,scope,binding]);
    await client.query("commit");
  } finally { client.release(); }
  const call = (path:string,body:string,headers:Record<string,string>) => worker.fetch(new Request(origin+"/api/v2/"+path,{
    method:"POST",headers:{origin,"content-type":"application/json",...headers},body,
  }),localEnv as never);
  const hook = async (organizationId:string,webhookTimestamp:number) => {
    const body = JSON.stringify({organizationId,webhookTimestamp,type:"Issue",data:{identifier:"TEST-1"}});
    return call("hooks/"+a.id+"/"+a.space+"/"+id,body,{"linear-signature":await hmacSha256Hex(secret,body)});
  };
  expect((await hook(mapping.upstream,Date.now()-120000)).status).toBe(404);
  expect((await hook(crypto.randomUUID(),Date.now())).status).toBe(404);
  expect((await hook(mapping.upstream,Date.now())).status).toBe(200);
  const list = (await ok(a.path+"receipts",a.owner)).items;
  expect(list).toHaveLength(1);
  const replay = () => call(a.path+"replay",JSON.stringify({connection:id,fingerprint:list[0].fingerprint}),{cookie:a.owner});
  let organization = crypto.randomUUID();
  vi.stubGlobal("fetch",async () => Response.json({data:{
    organization:{id:organization,urlKey:scope},
    issue:{identifier:"TEST-1",url:"https://linear.app/"+scope+"/issue/TEST-1",title:"Fixture",state:{name:"Open"}},
  }}));
  try {
    expect((await replay()).status).toBe(503);
    expect((await ok(a.path+"receipts",a.owner)).items[0].processed).toBeNull();
    organization = mapping.upstream;
    expect((await replay()).status).toBe(200);
    localEnv.PRIVATE_SOURCES = JSON.stringify([mapping,{...mapping,id:crypto.randomUUID()}]);
    expect((await replay()).status).toBe(404);
  } finally { vi.unstubAllGlobals(); }
},30000);

it.skipIf(!local(runtime) || !local(operator))("guards every documented account action on an enabled Worker", async () => {
  const a = await company();
  const b = await company();
  const {paths} = await ok("openapi.json","");
  for (const [template,methods] of Object.entries(paths)) {
    if (!template.startsWith("/accounts/")) continue;
    const path = template.slice(1).replace("{company}",a.id).replace("{space}",a.space);
    for (const method of Object.keys(methods as object)) {
      const payload = method==="post" ? {} : undefined;
      expect((await request(path,"",payload)).status,path).toBe(401);
      const unseen = await request(path,b.owner,payload);
      expect(unseen.status,path).toBe(404);
      expect(await unseen.json(),path).toEqual({error:"not_found"});
      expect(unseen.headers.get("cache-control")).toContain("no-store");
      expect(unseen.headers.has("etag")).toBe(false);
    }
  }
},30000);

describe.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_JOB))("disposable lifecycle",()=>{
  it("stores binary content outside listings and rechecks file grants",async()=>{
    const a = await company();
    const b = await company();
    const payload = Buffer.from([0,255,0,1,127,128,222,173,190,239]).toString("base64");
    const upload = {title:"Synthetic",payload};
    const {id} = await ok(a.path+"binary",a.owner,upload);
    const path = a.path+"binary?id="+id;
    const file = await ok(path,a.owner);
    expect(file).toEqual({id,payload,sha256:expect.stringMatching(/^[a-f0-9]{64}$/)});
    expect((await request(b.path+"binary?id="+id,b.owner)).status).toBe(404);
    expect((await request(path,b.owner)).status).toBe(404);
    expect((await request(path)).status).toBe(401);
    for (const route of ["export","records","search?q=Synthetic","detail?id="+id,"download?id="+id]) {
      expect(JSON.stringify(await ok(a.path+route,a.owner))).not.toContain(payload);
    }
    expect((await request(a.path+"binary",a.owner,{...upload,payload:"abc!"})).status).toBe(400);
    expect((await request(a.path+"binary",a.owner,{...upload,payload:Buffer.alloc(16385).toString("base64")})).status).toBe(413);
    const agent = (await ok(a.account+"agents",a.owner,{name:"File test"})).id;
    const issue = async (...actions:string[])=>{
      const key = await ok(a.account+"keys",a.owner,{agent,task:"file",environment:"test",
        grants:actions.map(action=>({space:a.space,action}))});
      return {authorization:"Bearer "+key.secret};
    };
    expect((await request(path,"",undefined,await issue("read"))).status).toBe(403);
    expect((await request(path,"",undefined,await issue("files"))).status).toBe(403);
    const full = await issue("files","read");
    expect((await ok(path,"",undefined,full)).payload).toBe(payload);
    await ok(a.account+"ungrant",a.owner,{agent,space:a.space});
    expect((await request(path,"",undefined,full)).status).toBe(404);
  },30000);

  it("fences overlapping scheduled runs, expires stale claims and checks grants again at commit",async()=>{
    const {claim,finish,scheduled} = await import("../src/private/local-jobs.ts");
    const a = await company();
    const b = await company();
    await ok(a.path+"records",a.owner,{title:"Same",body:"Fixture"});
    for (const target of [a,b]) await ok(target.path+"records",target.owner,{title:"Same",body:"Fixture"});
    const agent = (await ok(a.account+"agents",a.owner,{name:"Job"})).id;
    const issue = (...actions:string[])=>ok(a.account+"keys",a.owner,{agent,task:"job",environment:"test",
      grants:actions.map(action=>({space:a.space,action}))});
    const key = await issue("digest","read");
    const job = {company:a.id,space:a.space,key:key.secret,enabled:true,runtime:runtime!,job:process.env.PM_TEST_JOB!};
    expect(await scheduled({...job,enabled:false})).toBe("disabled");
    await expect(scheduled({...job,job:"postgresql://example.invalid/db"})).rejects.toMatchObject({status:503});
    await expect(scheduled({...job,key:(await issue("read")).secret})).rejects.toMatchObject({status:403});
    await expect(scheduled({...job,company:b.id,space:b.space})).rejects.toMatchObject({status:404});
    const leases = (await Promise.all([claim(job),claim(job)])).filter(Boolean);
    expect(leases).toHaveLength(1);
    await sql.query("update digest_leases set expires=now() where company=$1 and space=$2",[a.id,a.space]);
    const second = await claim(job);
    await expect(finish(job,leases[0]!)).rejects.toMatchObject({status:409});
    const next = {...job,key:(await issue("read","digest")).secret};
    await expect(finish(next,second!)).rejects.toMatchObject({status:409});
    await ok(a.account+"revoke",a.owner,{key:key.id});
    await expect(finish(job,second!)).rejects.toMatchObject({status:404});
    await sql.query("update digest_leases set expires=now() where company=$1 and space=$2",[a.id,a.space]);
    expect(await scheduled(next)).toMatch(/^digest:/);
    expect(await scheduled(next)).toBe("skipped");
    const digests = async (t:typeof a)=>(await ok(t.path+"records",t.owner)).records.filter((r:{kind:string})=>r.kind==="digest");
    expect(await digests(a)).toEqual([expect.objectContaining({body:"2"})]);
    expect(await digests(b)).toEqual([]);
  },30000);
});

describe.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_JOB))("offline operator rehearsal",()=>{
  it("validates immutable provenance, quarantines unknowns and runs the CLI twice without duplicates",async()=>{
    const {spawnSync} = await import("node:child_process");
    const {mkdtempSync,writeFileSync,rmSync} = await import("node:fs");
    const {tmpdir} = await import("node:os");
    const {fileURLToPath} = await import("node:url");
    const dir = mkdtempSync(tmpdir()+"/pm-import-");
    const script = fileURLToPath(new URL("../../../scripts/private-backfill.mjs",import.meta.url));
    const a = await company(), b = await company();
    try {
      for (const target of [a,b]) {
        await sql.query("insert into import_sources values($1,$2,'legacy',$3,true)",[target.id,target.space,target.id]);
        const base = {company:target.id,space:target.space,source:"legacy",upstream:target.id,created:"2020-01-01T00:00:00.000Z",
          title:"Synthetic",body:target.id,disposition:"approved"};
        const rows = ["project","issue","comment","document","history","digest","archive"].map((kind,i)=>({
          ...base,kind,id:String(i),parent:i>1?"1":undefined,
        }));
        const run = (batch:unknown[],apply:boolean,expected=0)=>{
          writeFileSync(dir+"/batch.json",JSON.stringify(batch));
          const result = spawnSync(process.execPath,["--experimental-strip-types",script,dir+"/batch.json",
            target.id,target.space,"legacy",...(apply?["--apply-local"]:[])],{encoding:"utf8"});
          expect(result.status).toBe(expected);
          expect(result.stderr+result.stdout).not.toContain(target.id);
          return expected ? null : JSON.parse(result.stdout);
        };
        expect(run([...rows,{...base,id:"x",kind:"receipt"},{...base,id:"y",disposition:"exclude"}],false))
          .toMatchObject({eligible:7,unclassified:1,excluded:1,inserted:0});
        expect((await ok(target.path+"records",target.owner)).records).toHaveLength(0);
        expect(run(rows,true)).toMatchObject({inserted:7,matched:7});
        expect(run(rows,true)).toMatchObject({inserted:0,matched:7});
        run([{...rows[0],id:"extra"},{...rows[1],body:"wrong"}],true,1);
        run([{...rows[0],upstream:target===a?b.id:a.id}],true,1);
        run([{...rows[2],id:"orphan",parent:"missing"}],true,1);
        const list = await ok(target.path+"records",target.owner);
        expect(list.records).toHaveLength(7);
        expect(list.records.every((row:{body:string})=>row.body===target.id)).toBe(true);
        expect((await ok(target.path+"detail?id=import:legacy:2",target.owner)).parent).toBe("import:legacy:1");
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  },30000);

  it("contains one space, honors legal holds and restores only verified records into quarantine",async()=>{
    const {capture,contain,retain,restore} = await import("../src/private/local-recovery.ts");
    const a = await company(), b = await company();
    const scope = {company:a.id,space:a.space,operator:operator!};
    for (const t of [a,b]) {
      await sql.query("insert into recovery_policy(company,space,keep_days) values($1,$2,30)",[t.id,t.space]);
      await ok(t.path+"records",t.owner,{title:"Same",body:t.id});
    }
    const {id} = await ok(a.path+"binary",a.owner,{title:"Fixture",payload:"AAH/"});
    const parent = (await ok(a.path+"records",a.owner)).records.find((r:{kind:string})=>r.kind==="issue").id;
    await ok(a.path+"links",a.owner,{from:parent,to:id});
    await ok(a.path+"records",a.owner,{title:"Child",body:"Fixture",kind:"comment",parent});
    const published = await ok(a.path+"publish",a.owner,{id:parent,approved:true,summary:"Reviewed"});
    const agent = (await ok(a.account+"agents",a.owner,{name:"Test"})).id;
    const key = await ok(a.account+"keys",a.owner,{agent,task:"test",environment:"local",grants:[{space:a.space,action:"read"}]});
    const args = [a.id,a.space];
    await sql.query("insert into connections values($1,$2,gen_random_uuid(),'linear',$3,$4,true)",[...args,a.id,a.space]);
    await sql.query("update records set created=now()-interval '90 days' where company=$1 and space=$2",args);
    const archive = await capture(scope);
    expect(archive.content.includes(key.secret)).toBe(false);
    await contain(scope);
    expect((await request("me",a.owner)).status).toBe(401);
    expect((await request(a.path+"records","",undefined,{authorization:"Bearer "+key.secret})).status).toBe(404);
    expect((await sql.query("select active from connections where company=$1 and space=$2",args)).rows[0].active).toBe(false);
    expect(JSON.stringify(await ok("published",""))).not.toContain(published.slug);
    await expect(retain(scope,true)).rejects.toThrow("blocked");
    await sql.query("update recovery_policy set legal_hold=false where company=$1 and space=$2",args);
    expect(await retain(scope)).toEqual({records:3,receipts:0});
    expect((await capture(scope)).sha256).toBe(archive.sha256);
    await expect(restore(scope,archive.content,archive.sha256)).rejects.toThrow("empty");
    expect(await retain(scope,true)).toEqual({records:3,receipts:0});
    await expect(restore(scope,archive.content+" ",archive.sha256)).rejects.toThrow("Checksum");
    await expect(restore({...scope,company:b.id,space:b.space},archive.content,archive.sha256)).rejects.toThrow("Scope");
    await restore(scope,archive.content,archive.sha256);
    expect((await capture(scope)).sha256).toBe(archive.sha256);
    const address = (await sql.query('select email from "user" where id=$1',[a.person])).rows[0].email;
    expect((await request(a.path+"records",await login(address))).status).toBe(404);
    expect((await ok(b.path+"records",b.owner)).records).toEqual([expect.objectContaining({body:b.id})]);
    expect(JSON.stringify(await ok("published",""))).not.toContain(published.slug);
  },30000);
});

it.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_JOB))("keeps private sentinels out of v1 and stops overlapping database bindings",async()=>{
  const {legacyBindings} = await import("../src/private/isolation.ts");
  const a = await company();
  const marker = "synthetic-"+crypto.randomUUID();
  await ok(a.path+"records",a.owner,{title:marker,body:marker});
  const legacy = {...env,DATABASE_URL:process.env.DATABASE_URL,ADMIN_TOKEN:crypto.randomUUID(),PRIVATE_TOKEN_FIXTURE:marker};
  expect(Object.keys(legacyBindings(legacy as never)).some(key=>key.startsWith("PRIVATE_"))).toBe(false);
  const read = (path:string,bindings=legacy,token?:string) => worker.fetch(new Request(origin+"/api/"+path,{
    headers:{...(token?{authorization:"Bearer "+token}:{}),cookie:a.owner},
  }),bindings as never);
  for (const route of ["issues","issues.csv","search?q=synthetic","search/all?q=synthetic","projects","overview",
    "history/meta","tickets","tickets/stats","board/stats","pings/stats","dialog/stats","saved-views","docs","archive.jsonl"]) {
    const response = await read(route,legacy,route==="archive.jsonl"?legacy.ADMIN_TOKEN:undefined);
    expect(response.status,route).toBe(200);
    expect((await response.text()).includes(marker),route).toBe(false);
  }
  expect((await read("v2/"+a.path+"records",legacy,legacy.ADMIN_TOKEN)).status).toBe(401);
  const collision = {...legacy,DATABASE_URL:operator};
  for (const path of ["issues","v2/me"]) expect((await read(path,collision)).status).toBe(503);
  let ran = false;
  worker.scheduled({} as never,collision as never,{waitUntil(){ ran=true; }} as never);
  expect(ran).toBe(false);
},30000);

it.skipIf(!local(runtime) || !local(operator))("requires explicit activation and the mail binding even with valid sessions",async()=>{
  const a = await company();
  for (const extra of [{PRIVATE_SPACES_ENABLED:undefined},{PRIVATE_SPACES_ENABLED:"false"},{PRIVATE_MAIL:undefined}]) {
    for (const path of ["me","published",a.path+"records"]) {
      const res = await worker.fetch(new Request(origin+"/api/v2/"+path,{headers:{cookie:a.owner}}),{...env,...extra} as never);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({error:"disabled"});
      expect(res.headers.get("cache-control")).toContain("no-store");
    }
  }
  expect((await request(a.account+"me",a.owner)).status).toBe(404);
  expect((await request(a.account+"accept",a.owner,{invite:crypto.randomUUID()})).status).toBe(404);
  const {id} = await ok(a.path+"records",a.owner,{title:"Synthetic",body:"fixture"});
  const agent = (await ok(a.account+"agents",a.owner,{name:"Writer"})).id;
  const key = await ok(a.account+"keys",a.owner,{agent,environment:"local",task:"test",grants:[{space:a.space,action:"write"}]});
  const headers = {authorization:"Bearer "+key.secret};
  for (const parent of [id,crypto.randomUUID()]) {
    expect((await request(a.path+"records","",{title:"Child",body:"sample",parent},headers)).status).toBe(403);
    expect((await request(a.path+"links","",{from:parent,to:id},headers)).status).toBe(403);
  }
},30000);

describe.skipIf(!local(runtime) || !local(operator))("owner project moves",()=>{
  it("relocates one project atomically, preserves issue links and checks both scopes on every read",async()=>{
    const a = await company(), b = await company();
    const destination = (await ok(a.account+"spaces",a.owner,{name:"Portfolio"})).id;
    const path = a.account+"spaces/"+destination+"/";
    const {id} = await ok(a.path+"records",a.owner,{kind:"project",title:"Synthetic",body:"Fixture"});
    const plan = {id,destination};
    const preview = () => ok(a.path+"previewMove",a.owner,plan);
    const confirm = (checkpoint:string) => ({...plan,approved:true,checkpoint});
    expect((await ok(a.path+"destinations",a.owner)).spaces).toEqual([{id:destination,name:"Portfolio"}]);
    expect((await request(a.path+"previewMove",b.owner,plan)).status).toBe(404);
    expect((await request(a.path+"previewMove",a.owner,{id,destination:b.space})).status).toBe(404);
    const first = await preview();
    expect(first.blockers).toEqual([]);
    const issue = await ok(a.path+"records",a.owner,{title:"Direct",body:"Fixture",parent:id});
    expect((await request(a.path+"move",a.owner,confirm(first.checkpoint))).status).toBe(409);
    const current = await preview();
    expect(current).toMatchObject({issues:1,blockers:[]});
    expect((await request(a.path+"move",a.owner,{...plan,checkpoint:current.checkpoint})).status).toBe(409);
    const access = (role:string)=>ok(a.account+"membership",a.owner,{space:destination,person:a.person,role});
    await access("reader");
    expect((await ok(a.path+"destinations",a.owner)).spaces).toEqual([]);
    expect((await request(a.path+"move",a.owner,confirm(current.checkpoint))).status).toBe(404);
    await access("admin");
    const result = await ok(a.path+"move",a.owner,confirm((await preview()).checkpoint));
    expect(result).toEqual({id,destination,issues:1});
    expect((await ok(a.path+"records",a.owner)).records).toHaveLength(0);
    expect((await ok(path+"records",a.owner)).records).toHaveLength(2);
    expect((await ok(a.path+"detail?id="+issue.id,a.owner))).toMatchObject({parent:id,movedTo:destination});
    expect((await ok(path+"detail?id="+id,a.owner)).id).toBe(id);
    expect((await request(a.path+"move",a.owner,confirm(current.checkpoint))).status).toBe(404);
    expect((await ok(a.account+"audit",a.owner)).events).toContainEqual(expect.objectContaining({
      actor:a.person,operation:"project.move",space:a.space,target:JSON.stringify({id,destination,issues:1}),
    }));
    await access("none");
    expect((await request(a.path+"detail?id="+issue.id,a.owner)).status).toBe(404);
    await access("admin");
    const back = {id,destination:a.space};
    const {checkpoint} = await ok(path+"previewMove",a.owner,back);
    await ok(path+"move",a.owner,{...back,checkpoint,approved:true});
    expect((await ok(path+"detail?id="+id,a.owner)).movedTo).toBe(a.space);
    expect((await request(a.path+"move",a.owner,confirm(current.checkpoint))).status).toBe(409);
    expect((await ok(a.path+"records",a.owner)).records).toHaveLength(2);
  },30000);

  it("rejects a non-owner admin, membership drift, quarantine and restores that would duplicate a moved project",async()=>{
    const a = await company();
    const destination = (await ok(a.account+"spaces",a.owner,{name:"Portfolio"})).id;
    const {id} = await ok(a.path+"records",a.owner,{kind:"project",title:"Rollback",body:"Fixture"});
    const plan = {id,destination};
    const preview = () => ok(a.path+"previewMove",a.owner,plan);
    const email = crypto.randomUUID()+"@example.invalid";
    const {id:invite} = await ok(a.account+"invite",a.owner,{email,role:"admin"});
    const admin = await login(email);
    await ok("accept",admin,{invite});
    const {who:person} = await ok("me",admin);
    await ok(a.account+"membership",a.owner,{space:a.space,person,role:"admin"});
    expect((await preview()).blockers).toContain("Both spaces need identical members and roles.");
    await ok(a.account+"membership",a.owner,{space:destination,person,role:"admin"});
    expect((await request(a.path+"previewMove",admin,plan)).status).toBe(404);
    expect((await request(a.path+"destinations",admin)).status).toBe(404);
    const client = new pg.Client(runtime);
    await client.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)",[a.id,a.space]);
      expect((await client.query("update records set space=$1 where id=$2",[destination,id])).rowCount).toBe(0);
      await client.query("rollback");
    } finally { await client.end(); }
    const {capture,restore} = await import("../src/private/local-recovery.ts");
    const scope = {company:a.id,space:a.space,operator:operator!};
    const args = [a.id,a.space];
    await sql.query("insert into recovery_policy(company,space,keep_days) values($1,$2,7)",args);
    const saved = await capture(scope);
    expect((await preview()).blockers).toContain("Source has a retention policy.");
    await sql.query("delete from recovery_policy where company=$1 and space=$2",args);
    const {checkpoint} = await preview();
    const move = () => request(a.path+"move",a.owner,{...plan,checkpoint,approved:true});
    await sql.query("insert into recovery_policy(company,space,keep_days,quarantined) values($1,$2,7,true)",[a.id,destination]);
    expect((await ok(a.path+"destinations",a.owner)).spaces).toEqual([]);
    expect((await move()).status).toBe(404);
    await sql.query("delete from recovery_policy where company=$1 and space=$2",[a.id,destination]);
    const responses = await Promise.all([move(),move()]);
    expect(responses.map(r=>r.status).sort()).toEqual([200,404]);
    await sql.query("insert into recovery_policy(company,space,keep_days,quarantined) values($1,$2,7,true)",args);
    await expect(restore(scope,saved.content,saved.sha256)).rejects.toThrow("moved after capture");
    expect((await sql.query("select space from records where company=$1 and id=$2",[a.id,id])).rows).toEqual([{space:destination}]);
  },30000);

  it("blocks linked, published, nested, duplicate and differently granted moves without changes",async()=>{
    const a = await company();
    const destination = (await ok(a.account+"spaces",a.owner,{name:"Other"})).id;
    const project = {kind:"project",title:"Same",body:"Fixture"};
    const {id} = await ok(a.path+"records",a.owner,project);
    const issue = await ok(a.path+"records",a.owner,{title:"One",body:"Fixture",parent:id});
    await ok(a.path+"records",a.owner,{title:"Two",body:"Fixture",parent:issue.id});
    await ok(a.path+"links",a.owner,{from:issue.id,to:id});
    const pub = await ok(a.path+"publish",a.owner,{id,approved:true,summary:"Synthetic"});
    await ok(a.account+"spaces/"+destination+"/records",a.owner,project);
    const agent = (await ok(a.account+"agents",a.owner,{name:"Agent"})).id;
    const key = await ok(a.account+"keys",a.owner,{agent,environment:"test",task:"qa",grants:[{space:a.space,action:"read"}]});
    const plan = {id,destination};
    expect((await request(a.path+"previewMove","",plan,{authorization:"Bearer "+key.secret})).status).toBe(404);
    const {blockers,checkpoint} = await ok(a.path+"previewMove",a.owner,plan);
    expect(blockers).toHaveLength(5);
    expect((await request(a.path+"move",a.owner,{...plan,checkpoint,approved:true})).status).toBe(409);
    expect((await ok("published","")).items).toContainEqual({slug:pub.slug,summary:"Synthetic"});
    expect((await ok(a.path+"detail?id="+issue.id,a.owner)).links).toEqual([id]);
  },30000);
});

it.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_IMPORT))(
  "seeds synthetic owners once and classifies one project through the rollback-only CLI", async()=>{
    const {spawnSync} = await import("node:child_process");
    const {mkdtempSync,writeFileSync,rmSync} = await import("node:fs");
    const {tmpdir} = await import("node:os");
    const {fileURLToPath} = await import("node:url");
    const {classify} = await import("../src/private/local-onboarding.ts");
    const {backfill} = await import("../src/private/backfill.ts");
    const dir = mkdtempSync(tmpdir()+"/pm-seed-");
    const script = fileURLToPath(new URL("../../../scripts/private-onboard.mjs",import.meta.url));
    const uid = ()=>crypto.randomUUID();
    const company = uid(), workspace = uid(), space = uid(), project = uid();
    const email = uid()+"@example.invalid";
    const seed = {company,workspace,owner:email,name:"Synthetic North",spaces:[
      {id:space,name:"Work",projects:[project]},{id:uid(),name:"Portfolio",projects:[]},
    ]};
    function run(mode:string, data:unknown, checkpoint?:string, fail=false, env=process.env) {
      writeFileSync(dir+"/input.json",JSON.stringify(data),{mode:0o600});
      const result = spawnSync(process.execPath,["--experimental-strip-types",script,mode,dir+"/input.json",
        ...(checkpoint?[checkpoint]:[])],{encoding:"utf8",env});
      expect(result.status,mode).toBe(fail ? 1 : 0);
      for (const value of [email,company,space,project,workspace,"Synthetic"]) expect(result.stderr+result.stdout).not.toContain(value);
      return fail ? null : JSON.parse(result.stdout);
    }
    const count = async (table:string)=>(await sql.query("select 1 from "+table+" where company=$1",[company])).rowCount;
    try {
      const plan = run("seed-plan",seed);
      expect(plan).toMatchObject({newAccounts:1,spaces:2,mappings:1,rolledBack:true});
      expect(await count("spaces")).toBe(0);
      run("seed-local",seed,undefined,true);
      run("seed-local",{...seed,name:"Changed"},plan.checkpoint,true);
      run("seed-plan",{...seed,owner:"invalid"},undefined,true);
      run("seed-plan",{...seed,spaces:[...seed.spaces,{id:uid(),name:"WORK",projects:[]}]},undefined,true);
      expect(run("seed-local",seed,plan.checkpoint).newAccounts).toBe(1);
      expect(run("seed-local",seed,plan.checkpoint).newAccounts).toBe(0);
      expect(await count("invitations")).toBe(1);
      expect(await count("memberships")).toBe(0);
      const other = {...seed,company:uid(),name:"Synthetic South",owner:uid()+"@example.invalid",
        spaces:[{id:uid(),name:"Work",projects:[uid()]}]};
      run("seed-plan",other,undefined,true);
      other.workspace = uid();
      const south = run("seed-plan",other);
      run("seed-local",other,south.checkpoint);
      await sql.query("delete from invitations where company=$1",[other.company]);
      run("seed-local",other,south.checkpoint,true);
      const owner = await login(email);
      const me = await ok("me",owner);
      await ok("accept",owner,{invite:me.invitations[0].id});
      expect(run("seed-local",seed,plan.checkpoint).newAccounts).toBe(0);
      const account = "accounts/"+company+"/";
      const path = account+"spaces/"+space+"/";
      expect((await request(path+"records",owner)).status).toBe(404);
      await ok(account+"membership",owner,{space,person:me.who,role:"admin"});
      const row = {created:"2024-01-01T00:00:00.000Z",title:"Same",body:"Synthetic",disposition:"approved"};
      const item = (id:string)=>({...row,id,uri:"fixture://"+workspace+"/projects/"+id});
      const root = item(project), sibling = item(uid());
      const issue = (parent:typeof root,id=uid())=>({...row,id,project:parent.id,uri:parent.uri+"/issues/"+id});
      const first = issue(root), second = issue(root), foreign = issue(sibling);
      const snapshot = {company,space,workspace,project,projects:[sibling,root],
        issues:[first,second,foreign,{...issue(root),disposition:"exclude"},{...issue(root),disposition:"review"}],
        references:[{from:first.uri,to:second.uri,disposition:"approved"},{from:first.uri,to:foreign.uri,disposition:"approved"},
          {from:root.uri,to:first.uri,disposition:"exclude"}]};
      const report = run("dry-run",snapshot);
      expect(report).toMatchObject({sameNameProjects:1,otherProjects:1,unmapped:2,excluded:1,eligible:3,links:3,
        plannedReferences:1,unresolvedReferences:1,excludedReferences:1,matched:0,rolledBack:true});
      expect(run("dry-run",snapshot,report.checkpoint)).toEqual(report);
      run("dry-run",{...snapshot,references:[]},report.checkpoint,true);
      run("dry-run",{...snapshot,company:other.company,space:other.spaces[0]!.id},undefined,true);
      run("dry-run",{...snapshot,space:seed.spaces[1]!.id},undefined,true);
      run("dry-run",{...snapshot,issues:[first,first]},undefined,true);
      run("dry-run",{...snapshot,issues:[{...first,project:sibling.id}]},undefined,true);
      run("dry-run",{...snapshot,projects:[sibling]},undefined,true);
      run("dry-run",snapshot,undefined,true,{...process.env,PM_TEST_IMPORT:process.env.PM_TEST_IMPORT+"?sslmode=disable"});
      for (const uri of [first.uri+"#extra",first.uri.replace("/issues/","/./issues/"),first.uri.replace("/issues/","%2Fissues/")])
        expect(()=>classify({...snapshot,issues:[{...first,uri}]})).toThrow();
      expect(await count("records")).toBe(0);
      expect(await count("provenance")).toBe(0);
      expect(await count("publications")).toBe(0);
      expect(await count("memberships")).toBe(1);
      // Separately verify the planned detail URLs against a disposable fixture
      // populated with the older local importer. The new CLI cannot commit rows.
      const {source,batch,links,edges} = classify(snapshot);
      const db = new pg.Client(process.env.PM_TEST_IMPORT);
      await db.connect();
      try { await backfill(db,company,space,source,batch,true); }
      finally { await db.end(); }
      expect(links.get(root.uri)?.legacy).toBe("/projects/"+project);
      expect(links.get(first.uri)?.legacy).toBe("/issues/"+first.id);
      const detail = await ok(edges[0]!.from.slice("/api/v2/".length),owner);
      expect(detail.parent).toBe("import:"+source+":"+project);
      expect(detail.links).toEqual([]);
      const destination = seed.spaces[1]!.id;
      await ok(account+"membership",owner,{space:destination,person:me.who,role:"admin"});
      const imported = await ok(path+"previewMove",owner,{id:detail.parent,destination});
      expect(imported.blockers.join(" ")).toContain("human-created");
      expect(run("dry-run",snapshot).matched).toBe(3);
      await sql.query("update import_sources set active=false where company=$1",[company]);
      run("dry-run",snapshot,undefined,true);
      run("seed-local",seed,plan.checkpoint,true);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  },60000);

describe.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_IMPORT))("staged project snapshots",()=>{
  it("plans 120 projects, applies across chunk boundaries once and rejects a damaged replay",async()=>{
    const {spawnSync} = await import("node:child_process");
    const {mkdtempSync,writeFileSync,rmSync} = await import("node:fs");
    const {tmpdir} = await import("node:os");
    const {fileURLToPath} = await import("node:url");
    const {fixture,review} = await import("./archive-fixture.ts");
    const a = await company();
    const spaces = [a.space];
    for (let i=1;i<8;i++) spaces.push((await ok(a.account+"spaces",a.owner,{name:"Space "+i})).id);
    const batch = Array.from({length:120},(_,i)=>fixture(a.id,i<101?a.space:spaces[1+i%7]!,i,i===0 ? 106 : 1));
    const dir = mkdtempSync(tmpdir()+"/stage-");
    const script = fileURLToPath(new URL("../../../scripts/private-stage.mjs",import.meta.url));
    function run(data:unknown,checkpoint?:string,fail=false,index=false) {
      writeFileSync(dir+"/manifest.json",JSON.stringify(data),{mode:0o600});
      const result = spawnSync(process.execPath,["--experimental-strip-types",script,index?"offline":"local",index?"index":checkpoint?"apply":"plan",
        dir+"/manifest.json",...(checkpoint?[checkpoint]:[])],{encoding:"utf8"});
      for (const text of [a.id,a.space,a.person,"Synthetic","fixture-org"]) expect(result.stdout+result.stderr).not.toContain(text);
      expect(result.status).toBe(fail?1:0);
      return fail ? null : JSON.parse(result.stdout);
    }
    try {
      const grants = [];
      for (const p of batch) grants.push(await review(sql,p,a.person));
      const index = run(batch,undefined,false,true);
      expect(index).toHaveLength(120);
      expect(index[0]).toMatchObject({index:0,digest:grants[0]!.digest,records:109,links:2,withheld:3});
      const plan = run(batch);
      expect(plan).toMatchObject({projects:120,records:585,links:240,withheld:360,duplicates:120,matched:0,inserted:0,rolledBack:true});
      expect(run([...batch].reverse())).toEqual(plan);
      run(batch,"0".repeat(64),true);
      run([{...batch[0],errors:["prior extraction failure"]}],undefined,true);
      run([batch[0],batch[0]],undefined,true);
      const last = grants.sort((x,y)=>x.source.localeCompare(y.source)).at(-1)!;
      await sql.query("update archive_reviews set active=false where upstream=$1",[last.upstream]);
      run(batch,plan.checkpoint,true);
      expect((await sql.query("select id from records where company=$1",[a.id])).rowCount).toBe(0);
      await sql.query("update archive_reviews set active=true where upstream=$1",[last.upstream]);
      expect(run(batch,plan.checkpoint)).toMatchObject({matched:0,inserted:120,rolledBack:false});
      expect(run(batch,plan.checkpoint)).toMatchObject({matched:120,inserted:0,records:585,links:240});
      expect((await request(a.path+"records?kind=private",a.owner)).status).toBe(400);
      const page = await ok(a.path+"records?kind=project",a.owner);
      expect(page.records).toHaveLength(50);
      expect(page.records.every((r:{kind:string})=>r.kind==="project")).toBe(true);
      expect((await ok(a.path+"records?kind=project&after="+page.next,a.owner)).records).toHaveLength(50);
      expect((await sql.query("select 1 from provenance where company=$1",[a.id])).rowCount).toBe(585);
      expect((await sql.query("select distinct space from provenance where company=$1",[a.id])).rowCount).toBe(8);
      await sql.query("update records set title='Changed' where company=$1 and id=$2",[a.id,last.root]);
      run(batch,plan.checkpoint,true);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  },90000);

  it("requires immutable source and both audiences, moves history and references, reverses and denies stale paths",async()=>{
    const {fixture,review} = await import("./archive-fixture.ts");
    const {prepare,stage} = await import("../src/private/stage-projects.ts");
    const a = await company(), b = await company();
    const destination = (await ok(a.account+"spaces",a.owner,{name:"Archive"})).id;
    const path = a.account+"spaces/"+destination+"/";
    const p = fixture(a.id,a.space,600,105);
    const {archive,entries} = await prepare(p);
    const db = new pg.Client(process.env.PM_TEST_IMPORT);
    await db.connect();
    try {
      await expect(stage(db,[p])).rejects.toThrow();
      await review(sql,p,a.person);
      await expect(stage(db,[{...p,company:b.id,space:b.space}])).rejects.toThrow();
      await expect(stage(db,[{...p,scope:"fixture-org/different"}])).rejects.toThrow();
      await expect(stage(db,[{...p,scope:p.scope+"/../extra"}])).rejects.toThrow();
      await expect(stage(db,[{...p,records:p.records.map(r=>({...r,title:"Altered"}))}])).rejects.toThrow();
      const report = await stage(db,[p]);
      await stage(db,[p],report.checkpoint);
      const plan = {id:archive.root,destination};
      const preview = ()=>ok(a.path+"previewMove",a.owner,plan);
      expect((await preview()).blockers.join(" ")).toContain("source review");
      await review(sql,p,a.person,destination);
      const ready = await preview();
      expect(ready).toMatchObject({imported:true,issues:105,links:2,related:2,blockers:[]});
      const move = ()=>request(a.path+"move",a.owner,{...plan,checkpoint:ready.checkpoint,approved:true});
      const agent = (await ok(a.account+"agents",a.owner,{name:"Test"})).id;
      expect((await request(a.account+"keys",a.owner,{agent,environment:"test",task:"recap",
        grants:[{space:a.space,action:"read"}]})).status).toBe(409);
      await sql.query("insert into people(company,person,role) values($1,$2,'member')",[a.id,b.person]);
      const grant = (space:string,role:string)=>request(a.account+"membership",a.owner,{space,person:b.person,role});
      expect((await grant(a.space,"reader")).status).toBe(409);
      expect((await grant(destination,"reader")).status).toBe(200);
      expect((await move()).status).toBe(409);
      await db.query("select pg_advisory_lock(hashtextextended($1,202))",[a.id]);
      try {
        expect((await grant(destination,"none")).status).toBe(200);
        expect((await grant(destination,"reader")).status).toBe(409);
        expect((await move()).status).toBe(409);
      } finally { await db.query("select pg_advisory_unlock(hashtextextended($1,202))",[a.id]); }
      await sql.query("update archive_reviews set active=false where space=$1",[destination]);
      expect((await move()).status).toBe(409);
      await sql.query("update archive_reviews set active=true, verified=now()-interval '2 hours',expires=now()-interval '1 hour' where space=$1",[destination]);
      expect((await move()).status).toBe(409);
      await sql.query("update archive_reviews set verified=now(),expires=now()+interval '1 hour' where space=$1",[destination]);
      const issue = entries.find(r=>r.external==="issue-0")!;
      const history = entries.find(r=>r.external==="change")!;
      await sql.query("insert into connections values($1,$2,gen_random_uuid(),'github',$3,$4,true)",[a.id,a.space,p.scope,crypto.randomUUID()]);
      expect((await move()).status).toBe(200);
      expect((await ok(a.path+"records",a.owner)).records).toHaveLength(0);
      expect(await ok(a.path+"detail?id="+issue.id,a.owner)).toMatchObject({movedTo:destination,links:[history.id]});
      expect(await ok(path+"detail?id="+history.id,a.owner)).toMatchObject({kind:"history",parent:issue.id});
      expect((await request(path+"detail?id="+issue.id,b.owner)).status).toBe(404);
      expect((await sql.query("select space from connections where company=$1",[a.id])).rows).toEqual([{space:a.space}]);
      await expect(stage(db,[p],report.checkpoint)).rejects.toThrow();
      const back = {id:archive.root,destination:a.space};
      const {checkpoint} = await ok(path+"previewMove",a.owner,back);
      await ok(path+"move",a.owner,{...back,checkpoint,approved:true});
      expect((await stage(db,[p],report.checkpoint)).matched).toBe(1);
      expect(await ok(path+"detail?id="+issue.id,a.owner)).toMatchObject({movedTo:a.space,links:[history.id]});
      expect((await move()).status).toBe(409);
      const extra = await ok(a.path+"records",a.owner,{kind:"comment",title:"Additional",body:"New",parent:issue.id});
      await expect(stage(db,[p])).rejects.toThrow();
      expect((await preview()).blockers.join(" ")).toContain("reconcile");
      await sql.query("delete from records where company=$1 and space=$2 and id=$3",[a.id,a.space,extra.id]);
      await sql.query("delete from edges where company=$1 and space=$2 and origin=$3",[a.id,a.space,issue.id]);
      expect((await preview()).blockers.join(" ")).toContain("reconcile");
      await expect(stage(db,[p])).rejects.toThrow();
      await ok(a.account+"membership",a.owner,{person:a.person,space:a.space,role:"none"});
      expect((await request(path+"detail?id="+issue.id,a.owner)).status).toBe(404);
    } finally { await db.end(); }
  },30000);
});

it.skipIf(!local(runtime) || !local(operator) || !local(process.env.PM_TEST_IMPORT))(
  "matches the inventory checkpoint through a separately reviewed staging dry run without persisting any project",async()=>{
    const {inventoryFixture}=await import("./inventory-fixture.ts");
    const {planInventory}=await import("../src/private/inventory.ts");
    const {review:attest}=await import("./archive-fixture.ts");
    const {stage}=await import("../src/private/stage-projects.ts");
    const a=await company();
    const {review,pinned,read}=await inventoryFixture(a.id,[a.space],a.person);
    const plan=await planInventory(review,pinned,read);
    const {projects}=plan.privateReview();
    const db=new pg.Client(process.env.PM_TEST_IMPORT);
    await db.connect();
    try {
      await expect(stage(db,projects)).rejects.toThrow();
      for (const project of projects) await attest(sql,project,a.person);
      const dry=await stage(db,projects);
      expect(dry).toMatchObject({rolledBack:true,projects:3,records:9,inserted:0,matched:0,links:0,checkpoint:plan.report.checkpoint});
      expect((await planInventory(review,pinned,read,dry.checkpoint)).report).toEqual(plan.report);
      expect((await ok(a.path+"records",a.owner)).records).toHaveLength(0);
      expect((await sql.query("select 1 from provenance where company=$1",[a.id])).rowCount).toBe(0);
    } finally { await db.end(); }
  },30000);

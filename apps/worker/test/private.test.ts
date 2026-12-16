import { it, expect, describe, afterAll } from "vitest";
import pg from "pg";
import worker from "../src/index.ts";

const origin = "https://test.invalid";
const deliveries = new Map<string,string>();
const runtime = process.env.PM_TEST_RUNTIME;
const operator = process.env.PM_TEST_OPERATOR;
const env = {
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
    headers: { origin, "content-type":"application/json", ...(cookie ? {cookie} : {}), ...extra },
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
  });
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
  });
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
  });

  it.skipIf(!local(process.env.PM_TEST_IMPORT))("rehearses quarantine, repeated IDs, idempotence and failed-batch rollback", async () => {
    const { backfill } = await import("../src/private/backfill.ts");
    const client = new pg.Client(process.env.PM_TEST_IMPORT);
    await client.connect();
    try {
      const a = await company();
      const b = await company();
      const mapped = (t: typeof a) => ({ company:t.id,space:t.space,id:"same",title:"Same",body:t.id,source:"example",disposition:"approved" as const });
      for (const t of [a,b]) {
        const row = mapped(t);
        const dry = await backfill(client,t.id,t.space,"example",[row,{...row,id:"unknown",space:undefined},{...row,id:"excluded",disposition:"exclude"}]);
        expect(dry).toMatchObject({eligible:1,unclassified:1,excluded:1,inserted:0});
        expect((await backfill(client,t.id,t.space,"example",[row],true)).inserted).toBe(1);
        expect((await backfill(client,t.id,t.space,"example",[row],true))).toMatchObject({inserted:0,matched:1});
        await expect(backfill(client,t.id,t.space,"example",[{...row,id:"second"},{...row,body:"conflict"}],true)).rejects.toThrow("rolled back");
        expect((await ok(t.path+"records",t.owner)).records).toEqual([expect.objectContaining({body:t.id})]);
      }
    } finally { await client.end(); }
  });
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
    expect((await call(a.path+"replay",replay,{cookie:a.owner})).status).toBe(404);
    expect(send).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); }
},15000);

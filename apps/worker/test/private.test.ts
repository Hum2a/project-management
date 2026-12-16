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

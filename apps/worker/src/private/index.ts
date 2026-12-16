import pg from "pg";
import type { Env } from "../env.ts";
import { identify, makeAuth } from "./auth.ts";
import { control, email, type Input } from "./control.ts";
import { budget, Denied, field, identifier, permissions, audit } from "./policy.ts";

function reply(data: unknown, status = 200, cookies: string[] = []) {
  const headers = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" });
  for (const cookie of cookies) headers.append("set-cookie",cookie);
  return Response.json(data,{ status,headers });
}

async function body(request: Request): Promise<Input> {
  if (request.method === "GET") return {};
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new Denied(400);
  const reader = request.body?.getReader();
  if (!reader) throw new Denied(400);
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) throw new Denied(413);
    text += decoder.decode(value,{ stream: true });
  }
  const parsed = JSON.parse(text + decoder.decode());
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Denied(400);
  return parsed;
}

async function run(request: Request, env: Env, pool: pg.Pool, db: pg.PoolClient) {
  const url = new URL(request.url);
  if (url.origin !== env.PRIVATE_ORIGIN || (url.protocol !== "https:" && !["127.0.0.1","localhost"].includes(url.hostname))) throw new Denied();
  if (!["GET","POST"].includes(request.method)) throw new Denied();
  const headers = request.headers;
  const origin = headers.get("origin");
  if ((origin && origin !== url.origin) || (!origin && request.method === "POST" && !headers.has("authorization"))) throw new Denied(403);
  if (headers.has("authorization") && headers.has("cookie")) throw new Denied(401);
  if (headers.has("x-api-key") || headers.has("x-agent")) throw new Denied(401);
  const input = await body(request);
  const path = url.pathname.slice("/api/v2/".length);
  const auth = makeAuth(env,pool);
  const role = (await db.query(`select current_user as name, rolsuper, rolbypassrls,
    pg_has_role(current_user,c.relowner,'MEMBER') as owner,c.relrowsecurity,c.relforcerowsecurity
    from pg_roles,pg_class c where rolname=current_user and c.oid='records'::regclass`)).rows[0];
  if (role.name !== "pm_runtime" || role.rolsuper || role.rolbypassrls || role.owner || !role.relrowsecurity || !role.relforcerowsecurity) throw new Denied(503);
  if (path.startsWith("auth/")) {
    if (request.method !== "POST" || headers.has("authorization")) throw new Denied();
    if (path === "auth/logout") {
      const result = await auth.api.signOut({ headers, asResponse: true });
      return reply({ ok: result.ok },result.ok ? 200 : 401,cookies(result.headers));
    }
    if (path !== "auth/code" && path !== "auth/verify") throw new Denied();
    if (!env.PRIVATE_MAIL) throw new Denied(503);
    const address = email(input.email);
    await budget(db,"otp:" + address,8);
    const eligible = await db.query(`select 1 from invitations where email=$1 and expires>now()
      union all select 1 from people p join "user" u on p.person=u.id where u.email=$1 and u."emailVerified" limit 1`,[address]);
    if (path === "auth/code") {
      if (eligible.rowCount) await auth.api.sendVerificationOTP({ body: { email: address, type: "sign-in" } });
      return reply({ ok: true });
    }
    if (!eligible.rowCount) throw new Denied(401);
    const result = await auth.api.signInEmailOTP({ body: { email: address, otp: field(input.code,8) }, asResponse: true });
    if (!result.ok) throw new Denied(401);
    return reply({ ok: true },200,cookies(result.headers));
  }
  const actor = await identify(auth,headers);
  if (!actor) throw new Denied(401);
  await budget(db,"principal:" + actor.id,120);
  const parts = path.split("/");
  const company = parts[0] === "accounts" ? identifier(parts[1]) : "";
  const space = parts.length === 5 && parts[2] === "spaces" ? identifier(parts[3]) : "";
  if (space) await budget(db,"space:" + actor.id + ":" + space,60);
  await db.query("begin");
  try {
    let data;
    if (space && parts.length === 5) {
      const actions = await permissions(db,actor,company,space);
      const op = request.method + " " + parts[4];
      if (op !== "GET records" && op !== "POST records") throw new Denied();
      if (!actions.has(request.method === "GET" ? "read" : "write")) throw new Denied(403);
      if (request.method === "GET") {
        data = { records: (await db.query(`select id,title,body from records where company=$1 and space=$2
          and kind='issue' order by created desc,id limit 50`, [company,space])).rows };
      } else {
        const id = crypto.randomUUID();
        await db.query("insert into records(company,space,id,kind,title,body,author) values($1,$2,$3,'issue',$4,$5,$6)",
          [company,space,id,field(input.title),field(input.body,12000),actor.id]);
        await audit(db,actor,company,space,op,id);
        data = { id };
      }
    } else {
      if (company ? parts.length !== 3 : !["me","accept"].includes(path)) throw new Denied();
      data = await control(db,auth,actor,company,request.method + " " + parts.at(-1),input);
    }
    await db.query("commit");
    return reply(data);
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

export async function privateApi(request: Request, env: Env) {
  if (!env.PRIVATE_DATABASE_URL || !env.PRIVATE_ORIGIN || (env.PRIVATE_AUTH_SECRET?.length ?? 0) < 32) {
    return reply({ error: "disabled" },503);
  }
  const pool = new pg.Pool({ connectionString: env.PRIVATE_DATABASE_URL, max: 2, connectionTimeoutMillis: 5000 });
  try {
    const db = await pool.connect();
    try { return await run(request,env,pool,db); }
    finally { db.release(); }
  } catch (error) {
    const status = error instanceof Denied ? error.status : error instanceof SyntaxError ? 400 :
      error instanceof pg.DatabaseError && error.code?.startsWith("23") ? 409 : 503;
    return reply({ error: status === 404 ? "not_found" : "request_failed" },status);
  } finally { await pool.end(); }
}

function cookies(headers: Headers) {
  return "getAll" in headers ? headers.getAll("Set-Cookie") :
    (headers as { getSetCookie(): string[] }).getSetCookie();
}

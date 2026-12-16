import { guide, privateSpec } from "./contract.ts";
import pg from "pg";
import type { Env } from "../env.ts";
import { identify, makeAuth } from "./auth.ts";
import { control, email, type Input } from "./control.ts";
import { records } from "./records.ts";
import { receive } from "./providers.ts";
import { budget, Denied, field, identifier } from "./policy.ts";

function reply(data: unknown, status = 200, cookies: string[] = []) {
  const headers = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" });
  for (const cookie of cookies) headers.append("set-cookie",cookie);
  return Response.json(data,{ status,headers });
}

async function body(request: Request): Promise<string> {
  if (request.method === "GET") return "{}";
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
  return text + decoder.decode();
}

async function run(request: Request, env: Env, pool: pg.Pool, db: pg.PoolClient) {
  const url = new URL(request.url);
  if (url.origin !== env.PRIVATE_ORIGIN || (url.protocol !== "https:" && !["127.0.0.1","localhost"].includes(url.hostname))) throw new Denied();
  if (!["GET","POST"].includes(request.method)) throw new Denied();
  const headers = request.headers;
  const path = url.pathname.slice("/api/v2/".length);
  const hook = path.startsWith("hooks/") && request.method === "POST";
  const origin = headers.get("origin");
  if ((origin && origin !== url.origin) || (!origin && !hook && request.method === "POST" && !headers.has("authorization"))) throw new Denied(403);
  if (headers.has("authorization") && headers.has("cookie")) throw new Denied(401);
  if (headers.has("x-api-key") || headers.has("x-agent")) throw new Denied(401);
  const raw = await body(request);
  const auth = makeAuth(env,pool);
  const role = (await db.query(`select current_user as name, rolsuper, rolbypassrls,
    pg_has_role(current_user,c.relowner,'MEMBER') as owner,c.relrowsecurity,c.relforcerowsecurity
    from pg_roles,pg_class c where rolname=current_user and c.oid='records'::regclass`)).rows[0];
  if (role.name !== "pm_runtime" || role.rolsuper || role.rolbypassrls || role.owner || !role.relrowsecurity || !role.relforcerowsecurity) throw new Denied(503);
  if (hook) {
    await db.query("begin");
    try {
      const result = await receive(db,env,path,headers,raw);
      await db.query("commit");
      return reply(result);
    } catch (error) {
      await db.query("rollback");
      throw error;
    }
  }
  if (path === "published" && request.method === "GET") {
    return reply({ items:(await db.query("select slug,summary from public_summaries order by slug limit 100")).rows });
  }
  const input: Input = JSON.parse(raw);
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Denied(400);
  if (path.startsWith("auth/")) {
    if (request.method !== "POST" || headers.has("authorization")) throw new Denied();
    if (path === "auth/logout") {
      const result = await auth.api.signOut({ headers, asResponse: true });
      return reply({ ok: result.ok },result.ok ? 200 : 401,cookies(result.headers));
    }
    if (path !== "auth/code" && path !== "auth/verify") throw new Denied();
    if (!env.PRIVATE_MAIL) throw new Denied(503);
    const address = email(input.email);
    const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(address));
    await budget(db,"otp:" + Array.from(new Uint8Array(hash)).join("."),8);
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
      data = await records(db,env,actor,company,space,request.method+" "+parts[4],input,url.searchParams);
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
  const path = new URL(request.url).pathname;
  if (request.method === "GET" && path === "/api/v2/openapi.json") return reply(privateSpec());
  if (request.method === "GET" && path === "/api/v2/guide") return new Response(guide,{headers:{"content-type":"text/plain; charset=utf-8","x-content-type-options":"nosniff"}});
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

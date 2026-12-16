import { guide, privateSpec } from "./contract.ts";
import pg from "pg";
import type { Env } from "../env.ts";
import { signInMethods } from "@pm/core";
import { identify, makeAuth } from "./auth.ts";
import { control, controls, type Input } from "./control.ts";
import { signIn } from "./signin.ts";
import { site, siteOps } from "./site.ts";
import { records } from "./records.ts";
import { receive } from "./providers.ts";
import { budget, Denied, field, identifier, requireRole } from "./policy.ts";

function reply(data: unknown, status = 200, cookies: string[] = [], redirect?: string) {
  const headers = new Headers({ "cache-control": "private, no-store", "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" });
  for (const cookie of cookies) headers.append("set-cookie",cookie);
  if (redirect) {
    headers.set("location",redirect);
    return new Response(null,{ status:302,headers });
  }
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
  await requireRole(db,"pm_runtime");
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
    const result = await signIn(db,auth,env,path,request.method,headers,input,url);
    return reply(result.data,result.status,result.cookies,result.redirect);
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
      data = await records(db,pool,env,actor,company,space,request.method+" "+parts[4],input,url.searchParams);
    } else {
      const op = request.method + " " + path;
      if (op === "GET site" || op === "POST workspaces" || (request.method === "POST" && siteOps.includes(path))) {
        data = await site(db,env,actor,op,input);
      } else {
        const root = request.method === "GET" ? path === "me" : path === "accept";
        const allowed = request.method === "GET" ? ["account","audit"] : controls;
        if (!root && (!company || parts.length !== 3 || !allowed.includes(parts[2]!))) throw new Denied();
        data = await control(db,auth,actor,company,request.method + " " + parts.at(-1),input,env);
      }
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
  const methods = signInMethods(env);
  if (env.PRIVATE_SPACES_ENABLED !== "true" || !env.PRIVATE_DATABASE_URL || !env.PRIVATE_ORIGIN ||
      !(methods.code || methods.link || methods.google) || (env.PRIVATE_AUTH_SECRET?.trim().length ?? 0) < 32) {
    return reply({ error: "disabled" },503);
  }
  const pool = new pg.Pool({ connectionString: env.PRIVATE_DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });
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


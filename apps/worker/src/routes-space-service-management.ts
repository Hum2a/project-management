import type { Context, Hono } from "hono";
import { hashBoardToken } from "@pm/core";
import { withAccount } from "./account-scope.ts";
import { databaseEnforcesIsolation, principalOf, type Principal } from "./accounts/session.ts";
import { getSql } from "./db.ts";
import type { Env } from "./env.ts";
import { limited, readJsonObject } from "./http.ts";
import { spaceServiceReadsEnabled, SPACE_SERVICE_TOKEN_PREFIX } from "./routes-space-service.ts";

type AppContext = Context<{ Bindings: Env }>;
type OwnerSession = Extract<Principal, { kind: "session" }>;
type Action = "list" | "create-principal" | "grant-read" | "revoke-grant" | "issue-key" | "rotate-key" | "revoke-key" | "disable-principal";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AGENT = /^[a-z][a-z0-9-]{0,63}$/;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

/** Issuance is deliberately limited to a loopback database in a closed
 * rehearsal. A real/private remote database, even with mis-set feature flags,
 * is not authorized for this phase. */
export function serviceManagementEnabled(env: Env): boolean {
  if (env.PRIVATE_SPACE_SERVICE_MANAGEMENT_ENABLED !== "true" || !spaceServiceReadsEnabled(env)) return false;
  try {
    return ["localhost","127.0.0.1","[::1]"].includes(new URL(env.DATABASE_URL!).hostname);
  } catch { return false; }
}

function owner(c: AppContext): OwnerSession | Response {
  if (!serviceManagementEnabled(c.env)) return json({ error: "space service management is not enabled for this database" },503);
  const who=principalOf(c.req.raw);
  if (who?.kind !== "session" || !who.sessionId || who.sessionId === "mcp" || c.req.header("authorization")) return json({ error: "sign in required" },401);
  if (who.role !== "owner") return json({ error: "account owner required" },403);
  if (c.req.param("accountId") !== who.account || !UUID.test(who.account)) return json({ error: "not found" },404);
  // Generic cookie auth checks this already; keep it explicit at the
  // credential issuance boundary, even for internal fixture requests.
  if (c.req.method !== "GET" && c.req.header("origin") !== c.env.SITE_ORIGIN) return json({ error: "cross-origin write denied" },403);
  return who;
}

function only(value: Record<string, unknown>, fields: string[]): boolean {
  const keys=Object.keys(value);
  return keys.length === fields.length && fields.every(k=>Object.hasOwn(value,k));
}

// Defense in depth: never serialize an arbitrary database object into the
// management response, even when its fixed audited definer is expected.
function object(v: unknown): Record<string,unknown> | null {
  return v!==null && typeof v==="object" && !Array.isArray(v) ? v as Record<string,unknown> : null;
}
function nullableText(v: unknown): string | null { return typeof v==="string" ? v : null; }
function credential(v: unknown) {
  const value=object(v);
  if (!value || typeof value.id!=="string" || !UUID.test(value.id) ||
      typeof value.principalId!=="string" || !UUID.test(value.principalId) || typeof value.expiresAt!=="string") return null;
  return { id:value.id, principalId:value.principalId, createdAt:nullableText(value.createdAt),
    createdBy:nullableText(value.createdBy), expiresAt:value.expiresAt, revokedAt:nullableText(value.revokedAt) };
}
function principal(v: unknown) {
  const value=object(v);
  if (!value || typeof value.id!=="string" || !UUID.test(value.id) ||
      typeof value.agentKey!=="string" || !AGENT.test(value.agentKey) || typeof value.label!=="string") return null;
  return { id:value.id,agentKey:value.agentKey,label:value.label,createdAt:nullableText(value.createdAt),disabledAt:nullableText(value.disabledAt) };
}
function projectResult(action: Action,data: Record<string,unknown>): unknown | null {
  if (action==="list") {
    if (![data.principals,data.grants,data.credentials,data.audit].every(Array.isArray)) return null;
    return {
      principals:(data.principals as unknown[]).map(principal).filter(x=>x!==null),
      grants:(data.grants as unknown[]).flatMap(v=>{const r=object(v);return r && typeof r.principalId==="string" && UUID.test(r.principalId)
        ? [{principalId:r.principalId,capabilities:Array.isArray(r.capabilities)?r.capabilities.filter(k=>k==="read"||k==="write"):[],createdAt:nullableText(r.createdAt)}]:[];}),
      credentials:(data.credentials as unknown[]).map(credential).filter(x=>x!==null),
      audit:(data.audit as unknown[]).flatMap(v=>{const r=object(v);return r && typeof r.action==="string" && r.action.startsWith("space.service.")
        ? [{id:nullableText(r.id),action:r.action,target:nullableText(r.target),actorUser:nullableText(r.actorUser),createdAt:nullableText(r.createdAt)}]:[];}),
      nextOffset:typeof data.nextOffset==="number" && Number.isInteger(data.nextOffset) && data.nextOffset>=0 && data.nextOffset<=10000?data.nextOffset:null,
    };
  }
  if (action==="create-principal") {const value=principal(data.principal);return value?{principal:value}:null;}
  if (action==="grant-read") return typeof data.principalId==="string" && UUID.test(data.principalId)
    && Array.isArray(data.capabilities) && data.capabilities.length===1 && data.capabilities[0]==="read" ? {principalId:data.principalId,capabilities:["read"]}:null;
  if (data.ok!==true) return null;
  if (action==="disable-principal") return {ok:true,revokedCredentials:typeof data.revokedCredentials==="number"?data.revokedCredentials:0};
  if (action==="revoke-grant") return {ok:true,removedCredentials:typeof data.removedCredentials==="number"?data.removedCredentials:0};
  return {ok:true};
}

export function registerSpaceServiceManagementRoutes(app: Hono<{ Bindings: Env }>): void {
  app.get("/api/v2/accounts/:accountId/service-management/status", async c => {
    try {
      const actor = owner(c);
      if (actor instanceof Response) return actor;
      if (!(await databaseEnforcesIsolation(c.env))) return json({ error: "space service database unavailable" },503);
      // A compatible older schema is valid for legacy traffic, but cannot
      // advertise management readiness until the exact migration is present.
      const rows = await withAccount(actor.account,()=>getSql(c.env.DATABASE_URL!)`SELECT EXISTS (
        SELECT 1 FROM public.schema_migrations WHERE id='1026_private_space_service_management.sql'
      ) AS installed`);
      if (rows[0]?.installed !== true) return json({ error: "space service management unavailable" },503);
      return json({ enabled:true, accountId:actor.account });
    } catch { return json({ error: "space service management unavailable" },503); }
  });
  const run = async (c: AppContext, action: Action) => {
    try {
      const actor=owner(c);
      if (actor instanceof Response) return actor;
      const space = action === "disable-principal" ? null : (c.req.param("spaceId") ?? "");
      if (space !== null && !UUID.test(space)) return json({ error: "not found" },404);
      if (!(await databaseEnforcesIsolation(c.env))) return json({ error: "space service database is unavailable" },503);
      if (await limited(c.req.raw,c.env,"space-service-management",30)) return json({ error: "rate limited" },429);
      let target: string | null=null, agent: string | null=null, label: string | null=null;
      let days: number | null=null, offset: number | null=null, raw: string | null=null, hash: string | null=null;
      if (action === "list") {
        const value=c.req.query("offset") ?? "0";
        if (!/^\d+$/.test(value) || Number(value)>10000) return json({ error: "offset must be 0-10000" },400);
        offset=Number(value);
      } else {
        const parsed=await readJsonObject(c.req.raw,4000);
        if (!parsed.ok) return json({ error: parsed.error },parsed.status ?? 400);
        const body=parsed.value;
        if (action === "create-principal") {
          if (!only(body,["agentKey","label"]) || typeof body.agentKey !== "string" || !AGENT.test(body.agentKey) ||
              body.agentKey === "humza" || typeof body.label !== "string" || !body.label.trim() || body.label.trim().length>100) {
            return json({ error: "provide an agent key and label (1-100 characters)" },400);
          }
          agent=body.agentKey; label=body.label.trim();
        } else if (action === "issue-key" || action === "rotate-key") {
          const expected=action === "issue-key" ? ["principalId","expiresInDays"] : ["expiresInDays"];
          if (!only(body,expected) || !Number.isInteger(body.expiresInDays) || Number(body.expiresInDays)<1 || Number(body.expiresInDays)>90) {
            return json({ error: "expiry must be an integer from 1-90 days" },400);
          }
          if (action === "issue-key" && typeof body.principalId !== "string") return json({ error: "not found" },404);
          target=action === "issue-key" ? body.principalId as string : (c.req.param("credentialId") ?? "");
          if (!UUID.test(target)) return json({ error: "not found" },404);
          days=Number(body.expiresInDays);
          raw=SPACE_SERVICE_TOKEN_PREFIX+Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join("");
          hash=await hashBoardToken(raw);
        } else {
          if (!only(body,[])) return json({ error: "no body accepted" },400);
          target=action === "revoke-key" ? (c.req.param("credentialId") ?? "") : (c.req.param("principalId") ?? "");
          if (!UUID.test(target)) return json({ error: "not found" },404);
        }
      }
      const rows=await withAccount(actor.account,()=>getSql(c.env.DATABASE_URL!)`SELECT public.pm_space_manage_service(
        ${actor.account}::uuid,${space}::uuid,${actor.userId},${action},${target}::uuid,${agent},${label},${hash},${days}::integer,${offset}::integer
      ) AS result`);
      const result=rows[0]?.result;
      if (!result || typeof result!=="object" || Array.isArray(result)) return json({ error: "not found" },404);
      const data=result as Record<string,unknown>;
      if (data.error==="conflict") return json({ error:"an existing grant differs; explicitly revoke it first" },409);
      if (Object.hasOwn(data,"error")) return json({ error:"space service management unavailable" },503);
      // Return raw key once, only after confirmed committed, redacted
      // verifier metadata. Never persist, include in audit, or log it.
      if (raw!==null) {
        const value=credential(data.credential);
        if (!value) return json({ error:"space service management unavailable" },503);
        return json({ credential:value,token:raw },201);
      }
      const redacted=projectResult(action,data);
      if (!redacted) return json({ error:"space service management unavailable" },503);
      return json(redacted,action==="create-principal"?201:200);
    } catch (error) {
      console.error(JSON.stringify({ route:"space-service-management",error:error instanceof Error?error.name:"unknown" }));
      return json({ error:"space service management unavailable" },503);
    }
  };
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/manage", c=>run(c,"list"));
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/principals", c=>run(c,"create-principal"));
  app.put("/api/v2/accounts/:accountId/spaces/:spaceId/service/grants/:principalId", c=>run(c,"grant-read"));
  app.delete("/api/v2/accounts/:accountId/spaces/:spaceId/service/grants/:principalId", c=>run(c,"revoke-grant"));
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials", c=>run(c,"issue-key"));
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials/:credentialId/rotate", c=>run(c,"rotate-key"));
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/credentials/:credentialId/revoke", c=>run(c,"revoke-key"));
  app.post("/api/v2/accounts/:accountId/service-principals/:principalId/disable", c=>run(c,"disable-principal"));
}

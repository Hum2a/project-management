import type { Context, Hono } from "hono";
import { bearerToken, hashBoardToken } from "@pm/core";
import { withAccount } from "./account-scope.ts";
import { accountsConfigured, accountsEnabled, databaseEnforcesIsolation } from "./accounts/session.ts";
import { getSql, getSystemSql, text, type Sql } from "./db.ts";
import type { Env } from "./env.ts";
import { limited } from "./http.ts";
import { privateSpaceFenceEnabled } from "./private-space-fence.ts";
import { handleProjectsMcp } from "./mcp-http.ts";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { OFFICIAL_SPACE_KEY_PREFIX, officialSpaceKeyEnabled, resolveOfficialSpaceKey, type OfficialSpaceKeyScope } from "./accounts/official-space-key.ts";

export const SPACE_SERVICE_TOKEN_PREFIX = "pm_space_service_";
const KEY = /^pm_space_service_[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type AppContext = Context<{ Bindings: Env }>;
type VerifiedService = { kind:"legacy"; account: string; spaceId: string; credentialId: string; principalId: string } | ({kind:"plugin"} & OfficialSpaceKeyScope);

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

export function spaceServiceReadsEnabled(env: Env): boolean {
  return env.PRIVATE_SPACE_SERVICE_READS_ENABLED === "true" && privateSpaceFenceEnabled(env) &&
    env.PRIVATE_SPACE_METADATA_ENABLED === "true" && env.PRIVATE_SPACE_PROJECTS_ENABLED === "true" &&
    env.PRIVATE_SPACE_NATIVE_TICKETS_ENABLED === "true" && accountsEnabled(env) && accountsConfigured(env);
}

function page(c: AppContext): { limit: number; offset: number } | null {
  const limit = c.req.query("limit") ?? "50", offset = c.req.query("offset") ?? "0";
  if (!/^\d+$/.test(limit) || !/^\d+$/.test(offset) || Number(limit) < 1 || Number(limit) > 100 || Number(offset) > 10000) return null;
  return { limit: Number(limit), offset: Number(offset) };
}

async function verified(c: AppContext): Promise<VerifiedService | Response> {
  if (!spaceServiceReadsEnabled(c.env)) return json({ error: "space service reads are not enabled" }, 503);
  const present = bearerToken(c.req.header("authorization") ?? null);
  // No cookies, owner/admin token, board token, upstream token, or agent label.
  const plugin=present?.startsWith(OFFICIAL_SPACE_KEY_PREFIX)===true;
  if (!present || (plugin?!officialSpaceKeyEnabled(c.env):!KEY.test(present))) return json({ error: "unauthorized" }, 401);
  if (await limited(c.req.raw, c.env, "space-service-read", 60)) return json({ error: "rate limited" }, 429);
  if (!(await databaseEnforcesIsolation(c.env))) return json({ error: "space service database is unavailable" }, 503);
  if(plugin){
    const scope=await resolveOfficialSpaceKey(c.env,present);
    if(!scope)return json({error:"unauthorized"},401);
    if(c.req.param("accountId")!==scope.account||c.req.param("spaceId")!==scope.spaceId)return json({error:"not found"},404);
    return {kind:"plugin",...scope};
  }
  const hash = await hashBoardToken(present);
  const rows = await getSystemSql(c.env.DATABASE_URL!)`SELECT account_id,space_id,credential_id,principal_id
    FROM public.account_for_space_service_token(${hash})`;
  const row = rows.length === 1 ? rows[0] : null;
  if (!row) return json({ error: "unauthorized" }, 401);
  const account = String(row.account_id), spaceId = String(row.space_id), credentialId = String(row.credential_id), principalId = String(row.principal_id);
  if (![account, spaceId, credentialId, principalId].every(id => UUID.test(id))) return json({ error: "unauthorized" }, 401);
  if (c.req.param("accountId") !== account || c.req.param("spaceId") !== spaceId) return json({ error: "not found" }, 404);
  return { kind:"legacy",account, spaceId, credentialId, principalId };
}

function nextOffset(rows: unknown[], limit: number, offset: number) {
  return rows.length > limit && offset + limit <= 10000 ? offset + limit : null;
}

type Pagination = { limit: number; offset: number };

async function projectSummaries(sql: Sql, grant: VerifiedService, {limit, offset}: Pagination) {
  const rows = grant.kind==="plugin"?await sql`SELECT visible_space,id,name,state,progress,updated_at
    FROM public.pm_space_plugin_project_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.pluginKeyId},${limit + 1},${offset})`
    :await sql`SELECT visible_space,id,name,state,progress,updated_at
    FROM public.pm_space_service_project_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.credentialId}::uuid,${limit + 1},${offset})`;
  // Recheck current grant inside the same database statement, never cache
  // the result from token resolution.
  if (!rows.length) return null;
  const visible = rows.filter(r => r.id !== null);
  return { projects: visible.slice(0, limit).map(r => ({ id: String(r.id), name: text(r.name), state: text(r.state),
    progress: typeof r.progress === "number" && Number.isFinite(r.progress) ? r.progress : null, updatedAt: text(r.updated_at) })),
    nextOffset: nextOffset(visible, limit, offset) };
}

async function ticketSummaries(sql: Sql, grant: VerifiedService, projectId:string, {limit, offset}:Pagination) {
  const rows = grant.kind==="plugin"?await sql`SELECT visible_project,identifier,title,status,updated_at
    FROM public.pm_space_plugin_ticket_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.pluginKeyId},${projectId},${limit + 1},${offset})`
    :await sql`SELECT visible_project,identifier,title,status,updated_at
    FROM public.pm_space_service_ticket_rows(${grant.account}::uuid,${grant.spaceId}::uuid,${grant.credentialId}::uuid,${projectId},${limit + 1},${offset})`;
  if (!rows.length) return null;
  const visible = rows.filter(r => r.identifier !== null);
  return { tickets: visible.slice(0, limit).map(r => ({ key: String(r.identifier), title: text(r.title), status: String(r.status), updatedAt: text(r.updated_at) })),
    nextOffset: nextOffset(visible, limit, offset) };
}

function scopedSql<T>(c:AppContext, grant:VerifiedService, read:(sql:Sql)=>Promise<T>):Promise<T> {
  return withAccount(grant.account, () => read(getSql(c.env.DATABASE_URL!, grant.kind==="plugin"
    ?{kind:"plugin",spaceId:grant.spaceId,pluginKeyId:grant.pluginKeyId}
    :{kind:"service", spaceId: grant.spaceId, credentialId: grant.credentialId})));
}

function spaceServiceMcpEnabled(env:Env):boolean {
  if(env.PRIVATE_SPACE_SERVICE_MCP_ENABLED!=="true"||!spaceServiceReadsEnabled(env)) return false;
  try {return ["localhost","127.0.0.1","[::1]"].includes(new URL(env.DATABASE_URL!).hostname);}
  catch{return false;}
}

const paginationSchema = {
  limit:{type:"integer",minimum:1,maximum:100,default:50},
  offset:{type:"integer",minimum:0,maximum:10000,default:0},
};
export const PRIVATE_SPACE_SERVICE_MCP_TOOLS:Tool[] = [
  {
    name:"space_list_projects",
    description:"List only project summaries explicitly mapped to this key's single private space.",
    inputSchema:{type:"object",properties:paginationSchema,additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
  },
  {
    name:"space_list_native_tickets",
    description:"Read native ticket summaries for a project explicitly mapped to this key's private space.",
    inputSchema:{type:"object",properties:{...paginationSchema,projectId:{type:"string",minLength:1,maxLength:200}},required:["projectId"],additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false},
  },
];

function invalidArguments():never {throw Object.assign(new Error("Invalid tool arguments"),{code:"invalid_arguments"});}
function mcpPagination(args:Record<string,unknown>, ticket:boolean):Pagination {
  // SDK validates the RPC envelope, not all tool-specific arguments. Forbid
  // scope selectors, agent labels and any extra fields submitted by a client.
  if(Object.keys(args).some(k=>k!=="limit"&&k!=="offset"&&!(ticket&&k==="projectId"))) invalidArguments();
  const limit=args.limit??50, offset=args.offset??0;
  if(typeof limit!=="number"||!Number.isInteger(limit)||limit<1||limit>100||
    typeof offset!=="number"||!Number.isInteger(offset)||offset<0||offset>10000) invalidArguments();
  if((Object.hasOwn(args,"limit")&&args.limit===null)||(Object.hasOwn(args,"offset")&&args.offset===null)) invalidArguments();
  return {limit,offset};
}

/** Two explicit read-only summaries and an independent, default-off transport.
 * Never remember this credential as a generic Principal or route internally
 * through legacy MCP, app.fetch, provider adapters or arbitrary endpoints. */
export function registerSpaceServiceRoutes(app: Hono<{ Bindings: Env }>): void {
  const run = async (c: AppContext, read: (sql: Sql, grant: VerifiedService, pagination: Pagination) => Promise<unknown|null>) => {
    try {
      const grant = await verified(c);
      if (grant instanceof Response) return grant;
      const pagination = page(c);
      if (!pagination) return json({ error: "limit must be 1-100 and offset 0-10000" }, 400);
      const result=await scopedSql(c,grant,sql=>read(sql,grant,pagination));
      return result===null?json({error:"not found"},404):json(result);
    } catch (error) {
      // Log only the error's class, never token/hash, credential ID or path.
      console.error(JSON.stringify({ route: "space-service-read", error: error instanceof Error ? error.name : "unknown" }));
      return json({ error: "space service is unavailable" }, 503);
    }
  };
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/projects", (c) => run(c, projectSummaries));
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/projects/:projectId/tickets", (c) => run(c, async (sql,grant,pagination) => {
    const id=c.req.param("projectId")??"";
    if(!id||id.length>200)return null;
    return ticketSummaries(sql,grant,id,pagination);
  }));
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/mcp", async c=>{
    // The generic transport flag and credentials have no effect here.
    if(!spaceServiceMcpEnabled(c.env))return json({error:"not found"},404);
    const origin=c.req.header("origin");
    if(origin!==undefined&&(!c.env.SITE_ORIGIN||origin!==c.env.SITE_ORIGIN))return json({error:"origin not allowed"},403);
    try {
      const grant=await verified(c);
      if(grant instanceof Response)return grant;
      return await handleProjectsMcp(c.req.raw,{
        enabled:true,siteOrigin:c.env.SITE_ORIGIN,serverName:"projects-space-rehearsal",tools:PRIVATE_SPACE_SERVICE_MCP_TOOLS,
        authorize:async()=>({
          call:async(name,args)=>{
            const ticket=name==="space_list_native_tickets";
            if(!ticket&&name!=="space_list_projects")invalidArguments();
            const pagination=mcpPagination(args,ticket);
            const id=args.projectId;
            if(ticket&&(typeof id!=="string"||!id.length||id.length>200||/[\u0000-\u001f\u007f]/u.test(id)))invalidArguments();
            const result=await scopedSql<unknown>(c,grant,sql=>ticket?ticketSummaries(sql,grant,id as string,pagination):projectSummaries(sql,grant,pagination));
            if(result===null)throw Object.assign(new Error("Not found"),{code:"not_found"});
            return result;
          },
        }),
      });
    }catch(error){
      console.error(JSON.stringify({route:"space-service-mcp",error:error instanceof Error?error.name:"unknown"}));
      return json({error:"space service unavailable"},503);
    }
  });
}

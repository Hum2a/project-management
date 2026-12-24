import type { Context, Hono } from "hono";
import { betterAuth } from "better-auth";
import pg from "pg";
import { withAccount } from "./account-scope.ts";
import { databaseEnforcesIsolation, principalOf } from "./accounts/session.ts";
import { getSql } from "./db.ts";
import type { Env } from "./env.ts";
import { limited, readJsonObject } from "./http.ts";
import { serviceManagementEnabled } from "./routes-space-service-management.ts";
import { OFFICIAL_SPACE_KEY_CONFIG, OFFICIAL_SPACE_KEY_PREFIX, officialSpaceKeyEnabled, officialSpaceKeyOptions } from "./accounts/official-space-key.ts";

type AppContext = Context<{ Bindings: Env }>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY=/^pm_space_service_plugin_[a-f0-9]{64}$/;
function json(data:unknown,status=200):Response {
  return Response.json(data,{status,headers:{"cache-control":"private, no-store"}});
}
function object(x:unknown):Record<string,unknown>|null {
  return x!==null&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;
}
function textOrNull(x:unknown):string|null {return typeof x==="string"?x:null;}
function fields(body:Record<string,unknown>,expected:string[]):boolean {
  return Object.keys(body).length===expected.length&&expected.every(k=>Object.hasOwn(body,k));
}
function redacted(x:unknown) {
  const row=object(x);
  if(!row||typeof row.id!=="string"||!UUID.test(row.id)||typeof row.principalId!=="string"||!UUID.test(row.principalId)||
    typeof row.expiresAt!=="string"||typeof row.enabled!=="boolean")return null;
  return {id:row.id,principalId:row.principalId,enabled:row.enabled,createdAt:textOrNull(row.createdAt),
    expiresAt:row.expiresAt,lastUsedAt:textOrNull(row.lastUsedAt),revokedAt:textOrNull(row.revokedAt)};
}

/** No handler is installed on the regular browser Better Auth instance.
 * The issuer pool is private to one call and can insert only the server's
 * preallocated id, after verifying the actual owner session. Its INSERT
 * trigger binds scope, retires a rotated key and writes audit atomically. */
export function registerOfficialSpaceKeyLifecycleRoutes(app:Hono<{Bindings:Env}>):void {
  const run=async(c:AppContext)=>{
    try{
      if(c.env.PRIVATE_SPACE_BETTER_AUTH_LIFECYCLE_ENABLED!=="true"||!officialSpaceKeyEnabled(c.env)||!serviceManagementEnabled(c.env))
        return json({error:"official space key lifecycle unavailable"},503);
      const who=principalOf(c.req.raw);
      if(who?.kind!=="session"||!who.sessionId||who.sessionId==="mcp"||c.req.header("authorization"))return json({error:"sign in required"},401);
      if(who.role!=="owner")return json({error:"account owner required"},403);
      const space=c.req.param("spaceId")??"";
      if(who.account!==c.req.param("accountId")||!UUID.test(who.account)||!UUID.test(space))return json({error:"not found"},404);
      if(c.req.method!=="GET"&&c.req.header("origin")!==c.env.SITE_ORIGIN)return json({error:"cross-origin write denied"},403);
      if(!(await databaseEnforcesIsolation(c.env)))return json({error:"official space key database unavailable"},503);
      if(await limited(c.req.raw,c.env,"official-space-key-management",30))return json({error:"rate limited"},429);
      const manage=async(action:string,key:string|null,offset:number|null)=>{
        const rows=await withAccount(who.account,()=>getSql(c.env.DATABASE_URL!)`SELECT public.pm_space_plugin_owner_manage(
          ${who.account}::uuid,${space}::uuid,${who.userId},${who.sessionId},${action},${key},${offset}::integer) AS result`);
        return object(rows[0]?.result);
      };
      if(c.req.method==="GET"){
        const value=c.req.query("offset")??"0";
        if(!/^\d+$/.test(value)||Number(value)>10000)return json({error:"offset must be 0-10000"},400);
        const result=await manage("list",null,Number(value));
        if(!result||!Array.isArray(result.credentials))return json({error:"not found"},404);
        const credentials=result.credentials.map(redacted);
        if(credentials.some(x=>x===null))return json({error:"official space key lifecycle unavailable"},503);
        return json({credentials,nextOffset:typeof result.nextOffset==="number"?result.nextOffset:null});
      }
      const parsed=await readJsonObject(c.req.raw,4000);
      if(!parsed.ok)return json({error:parsed.error},parsed.status??400);
      const body=parsed.value,action=body.action;
      if(action==="revoke"){
        if(!fields(body,["action","keyId"])||typeof body.keyId!=="string"||!UUID.test(body.keyId))return json({error:"invalid key"},400);
        const result=await manage("revoke",body.keyId,null);
        return result?.ok===true?json({ok:true}):json({error:"not found"},404);
      }
      if(action!=="issue"&&action!=="rotate")return json({error:"invalid action"},400);
      const target=action==="issue"?body.principalId:body.keyId;
      if(!fields(body,["action",action==="issue"?"principalId":"keyId","expiresInDays"])||
        typeof target!=="string"||!UUID.test(target)||!Number.isInteger(body.expiresInDays)||
        Number(body.expiresInDays)<1||Number(body.expiresInDays)>90)return json({error:"invalid target or expiry (1-90 days)"},400);
      const id=crypto.randomUUID();
      const pool=new pg.Pool({connectionString:c.env.DATABASE_URL,max:1,
        options:"-c role=pm_space_plugin_issuer -c search_path=pm_space_plugin,pg_catalog"});
      try{
        const current=(await pool.query("SELECT current_user AS role,current_schema() AS schema")).rows[0];
        if(current?.role!=="pm_space_plugin_issuer"||current?.schema!=="pm_space_plugin")return json({error:"official space key lifecycle unavailable"},503);
        await pool.query(`SELECT set_config('app.plugin_issue_id',$1,false),set_config('app.plugin_issue_account',$2,false),
          set_config('app.plugin_issue_space',$3,false),set_config('app.plugin_issue_actor',$4,false),
          set_config('app.plugin_issue_session',$5,false),set_config('app.plugin_issue_principal',$6,false),
          set_config('app.plugin_issue_replace',$7,false)`,
        [id,who.account,space,who.userId,who.sessionId,action==="issue"?target:"",action==="rotate"?target:""]);
        const auth=betterAuth(await officialSpaceKeyOptions(pool,c.env.AUTH_SECRET!,c.env.SITE_ORIGIN!,id));
        const key=await auth.api.createApiKey({body:{configId:OFFICIAL_SPACE_KEY_CONFIG,userId:who.userId,
          name:"Space service key",expiresIn:Number(body.expiresInDays)*86400,permissions:{space:["read"]}}});
        if(key.id!==id||!KEY.test(key.key)||!key.expiresAt)return json({error:"official space key lifecycle unavailable"},503);
        return json({key:{id,expiresAt:key.expiresAt},token:key.key},201);
      }catch{return json({error:"official key issuance or rotation denied"},409);}
      finally{await pool.end().catch(()=>undefined);}
    }catch{return json({error:"official space key lifecycle unavailable"},503);}
  };
  app.get("/api/v2/accounts/:accountId/spaces/:spaceId/service/official-keys",run);
  app.post("/api/v2/accounts/:accountId/spaces/:spaceId/service/official-keys",run);
}

import { betterAuth, type BetterAuthOptions } from "better-auth";
import pg from "pg";
import type { Env } from "../env.ts";
import { getSystemSql } from "../db.ts";
import { databaseEnforcesIsolation } from "./session.ts";

export const OFFICIAL_SPACE_KEY_PREFIX="pm_space_service_plugin_";
export const OFFICIAL_SPACE_KEY_CONFIG="private-space-runtime";
const KEY=/^pm_space_service_plugin_[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PERMISSIONS={space:["read"]};

/** Actual dedicated official plugin adapter, never an HTTP handler. Default
 * human Better Auth is separate and must not mount these endpoints. Runtime
 * verification has database role rights only for verifier lookup and quotas.
 * Exported options also let the controlled local test fixture mint a
 * synthetic key directly as the migration owner; no runtime mint API. */
export async function officialSpaceKeyOptions(database:BetterAuthOptions["database"],secret:string,origin:string,issuerKeyId?:string) {
  // Keep plugin initialization out of ordinary Worker boot while disabled.
  const { apiKey }=await import("@better-auth/api-key");
  return {
    database,baseURL:origin,basePath:"/internal/private-space-key-verifier",
    secret,logger:{disabled:true},
    // The official plugin-only database intentionally contains no human
    // user/session/account/verification tables. The Worker exact catalog
    // guard checks every verifier field, constraint, role and reader
    // function instead. Never disable validation on the browser instance.
    advanced:{database:{validateSchema:false,...(issuerKeyId?{generateId:({model}: {model:string})=>model==="apikey"?issuerKeyId:false as const}:{})}},
    plugins:[apiKey({
      configId:OFFICIAL_SPACE_KEY_CONFIG,references:"user",storage:"database",fallbackToDatabase:false,
      deferUpdates:false,disableKeyHashing:false,enableSessionForAPIKeys:false,enableMetadata:false,
      defaultPrefix:OFFICIAL_SPACE_KEY_PREFIX,defaultKeyLength:64,
      customKeyGenerator:async()=>OFFICIAL_SPACE_KEY_PREFIX+Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join(""),
      startingCharactersConfig:{shouldStore:true,charactersLength:OFFICIAL_SPACE_KEY_PREFIX.length+6},
      keyExpiration:{defaultExpiresIn:86400,minExpiresIn:1,maxExpiresIn:90},
      rateLimit:{enabled:true,timeWindow:60_000,maxRequests:60},permissions:{defaultPermissions:{}},
    })],
  } satisfies BetterAuthOptions;
}

export function officialSpaceKeyEnabled(env:Env):boolean {
  if(env.PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED!=="true"||env.PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED!=="true"||
    env.PRIVATE_SPACE_METADATA_ENABLED!=="true"||env.PRIVATE_SPACE_PROJECTS_ENABLED!=="true"||
    env.PRIVATE_SPACE_NATIVE_TICKETS_ENABLED!=="true"||env.PRIVATE_SPACE_SERVICE_READS_ENABLED!=="true"||
    env.ACCOUNTS_ENABLED!=="true")return false;
  try {
    const u=new URL(env.DATABASE_URL!);
    return ["localhost","127.0.0.1","[::1]"].includes(u.hostname)&&!u.search&&
      typeof env.AUTH_SECRET==="string"&&env.AUTH_SECRET.length>=32&&Boolean(env.SITE_ORIGIN);
  }catch{return false;}
}
export type OfficialSpaceKeyScope={account:string;spaceId:string;principalId:string;pluginKeyId:string};

/** Returns only a verified immutable binding, never plugin key metadata,
 * owner reference, raw key/secret or a generic account/session principal.
 * Called only after the exact database drift guard has passed. */
export async function resolveOfficialSpaceKey(env:Env,raw:string):Promise<OfficialSpaceKeyScope|null> {
  if(!officialSpaceKeyEnabled(env)||!KEY.test(raw)||!(await databaseEnforcesIsolation(env)))return null;
  // A private one-connection pool with the restricted role applied at
  // connection startup. If startup options/role are unsupported, fail closed
  // before Better Auth touches any table.
  const pool=new pg.Pool({connectionString:env.DATABASE_URL,max:1,
    options:"-c role=pm_space_plugin_verifier -c search_path=pm_space_plugin,pg_catalog"});
  try{
    const current=(await pool.query("SELECT current_user AS role,current_schema() AS schema")).rows[0];
    if(current?.role!=="pm_space_plugin_verifier"||current?.schema!=="pm_space_plugin")return null;
    const auth=betterAuth(await officialSpaceKeyOptions(pool,env.AUTH_SECRET!,env.SITE_ORIGIN!));
    const result=await auth.api.verifyApiKey({body:{configId:OFFICIAL_SPACE_KEY_CONFIG,key:raw,permissions:PERMISSIONS}});
    const key=result.key;
    const expires=key?.expiresAt?new Date(key.expiresAt).getTime():NaN;
    if(!result.valid||!key||!key.enabled||key.configId!==OFFICIAL_SPACE_KEY_CONFIG||!key.id||
      key.id.length>200||!key.referenceId||key.referenceId.length>200||!Number.isFinite(expires)||expires<=Date.now())return null;
    const rows=await getSystemSql(env.DATABASE_URL!)`SELECT account_id,space_id,principal_id,plugin_key_id
      FROM public.account_for_space_plugin_key(${key.id},${key.referenceId})`;
    const row=rows.length===1?rows[0]:null;
    if(!row||row.plugin_key_id!==key.id)return null;
    const account=String(row.account_id),spaceId=String(row.space_id),principalId=String(row.principal_id);
    if(![account,spaceId,principalId].every(x=>UUID.test(x)))return null;
    return {account,spaceId,principalId,pluginKeyId:key.id};
  }catch{return null;}
  finally{await pool.end().catch(()=>undefined);}
}

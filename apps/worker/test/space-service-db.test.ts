import pg from "pg";
import { getMigrations } from "better-auth/db/migration";
import { pluginConfig, pluginOptions, syntheticPluginAdapter } from "./fixtures/space-api-key-plugin.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashBoardToken } from "@pm/core";
import { withAccount } from "../src/account-scope.ts";
import { getSql, getSystemSql } from "../src/db.ts";
import { databaseEnforcesIsolation, resetIsolationCheckForTests } from "../src/accounts/session.ts";
import { betterAuth } from "better-auth";
import { OFFICIAL_SPACE_KEY_CONFIG, officialSpaceKeyOptions, resolveOfficialSpaceKey } from "../src/accounts/official-space-key.ts";
import type { Env } from "../src/env.ts";
import worker from "../src/index.ts";
import { loopback } from "./seeded-database.ts";

const appUrl = process.env.PM_ACCOUNTS_APP_URL ?? "";
const adminUrl = process.env.PM_ACCOUNTS_ADMIN_URL ?? "";
const enabled = loopback(appUrl.replace(/:[^:@/]+@/, "@")) && loopback(adminUrl.replace(/:[^:@/]+@/, "@"));
const account = crypto.randomUUID(), foreignAccount = crypto.randomUUID();
const spaceId = crypto.randomUUID(), siblingSpace = crypto.randomUUID(), principalId = crypto.randomUUID(), credentialId = crypto.randomUUID();
const project = "read-service-" + crypto.randomUUID(), sibling = "read-service-" + crypto.randomUUID(), foreign = "read-service-" + crypto.randomUUID();
const ids = Array.from({ length: 3 }, () => "read-service-issue-" + crypto.randomUUID());
const fixtureKey = "pm_space_service_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
let nums: number[] = [];
let db: pg.Client;
const origin = "https://projects.example.test";
const base = `/api/v2/accounts/${account}/spaces/${spaceId}/service/projects`;
async function call(path = base, key = fixtureKey, method = "GET", extra:Partial<Env>={}) {
  const request = new Request(origin + path, { method, headers: { authorization: "Bearer " + key, origin } });
  return worker.fetch(request, {
    DATABASE_URL: appUrl, SITE_ORIGIN: origin, ACCOUNTS_ENABLED: "true", AUTH_SECRET: "synthetic-fixture-not-a-real-secret",
    PRIVATE_SPACE_METADATA_ENABLED: "true", PRIVATE_SPACE_PROJECTS_ENABLED: "true", PRIVATE_SPACE_NATIVE_TICKETS_ENABLED: "true",
    PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED: "true", PRIVATE_SPACE_SERVICE_READS_ENABLED: "true",...extra,
  } as never);
}
function serviceSql() { return getSql(appUrl, { kind:"service", spaceId, credentialId }); }

describe.skipIf(!enabled)("private-space synthetic service credential on restricted PostgreSQL", () => {
  beforeAll(async () => {
    db = new pg.Client(adminUrl);
    await db.connect();
    await db.query("INSERT INTO accounts(id,name) VALUES ($1,'Service fixture A'),($2,'Service fixture B')",[account,foreignAccount]);
    await db.query("INSERT INTO account_spaces(account_id,id,name) VALUES ($1,$2,'A'),($1,$3,'Sibling'),($4,$2,'Foreign')",[account,spaceId,siblingSpace,foreignAccount]);
    await db.query("INSERT INTO space_service_principals(account_id,id,agent_key,label) VALUES ($1,$2,'dot','Synthetic fixture')",[account,principalId]);
    await db.query("INSERT INTO space_service_grants(account_id,space_id,principal_id,capabilities) VALUES ($1,$2,$3,ARRAY['read']),($1,$4,$3,ARRAY['read'])",[account,spaceId,principalId,siblingSpace]);
    await db.query("INSERT INTO space_service_credentials(account_id,id,space_id,principal_id,token_hash,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '1 day')",
      [account,credentialId,spaceId,principalId,await hashBoardToken(fixtureKey)]);
    await db.query("INSERT INTO projects(id,name,slug,account_id,raw) VALUES ($1,'Visible','read-service-visible',$4,'{\"hidden\":true}'),($2,'Sibling','read-service-sibling',$4,'{}'),($3,'Foreign','read-service-foreign',$5,'{}')",[project,sibling,foreign,account,foreignAccount]);
    await db.query("INSERT INTO space_project_assignments(account_id,space_id,project_id) VALUES ($1,$2,$3),($1,$4,$5),($6,$2,$7)",[account,spaceId,project,siblingSpace,sibling,foreignAccount,foreign]);
    for (let i=0;i<ids.length;i++) {
      const n=(await db.query("SELECT nextval('native_ticket_number_seq')::int AS n")).rows[0].n as number;
      nums.push(n);
      await db.query("INSERT INTO issues(id,identifier,title,project_id,source_id,source_kind,account_id,raw) VALUES ($1,$2,$3,$4,'projects','projects',$5,'{\"private\":true}')",[ids[i],`PRJ-${n}`,`Fixture ${i}`,i===1?sibling:project,account]);
      await db.query("INSERT INTO native_tickets(issue_id,number,creator_agent,account_id,origin) VALUES ($1,$2,'dot',$3,$4)",[ids[i],n,account,i===2?"github":"api"]);
    }
    resetIsolationCheckForTests();
  });
  afterAll(async () => {
    resetIsolationCheckForTests();
    if (!db) return;
    await db.query("DELETE FROM native_tickets WHERE issue_id=ANY($1::text[])",[ids]);
    await db.query("DELETE FROM issues WHERE id=ANY($1::text[])",[ids]);
    await db.query("DELETE FROM projects WHERE id IN ($1,$2,$3)",[project,sibling,foreign]);
    await db.query("DELETE FROM accounts WHERE id IN ($1,$2)",[account,foreignAccount]); // cascades only fixtures, including keys
    await db.end();
  });

  it("uses actual synthetic key and current single-space mapping; no imported, sibling or foreign rows", async () => {
    const listed=await call();
    expect(listed.status).toBe(200);
    expect(listed.headers.get("cache-control")).toBe("private, no-store");
    const body=await listed.json() as {projects:Record<string,unknown>[]};
    expect(body.projects.map(p=>p.id)).toEqual([project]);
    expect(Object.keys(body.projects[0]!).sort()).toEqual(["id","name","progress","state","updatedAt"].sort());
    const tickets=await call(base+"/"+project+"/tickets");
    expect(tickets.status).toBe(200);
    const data=await tickets.json() as {tickets:Record<string,unknown>[]};
    expect(data.tickets.map(t=>t.key)).toEqual([`PRJ-${nums[0]}`]);
    expect(Object.keys(data.tickets[0]!).sort()).toEqual(["key","title","status","updatedAt"].sort());
    // A principal with two grants still has a key for exactly one space.
    expect((await call(base.replace(spaceId,siblingSpace))).status).toBe(404);
    expect((await call(base.replace(account,foreignAccount))).status).toBe(404);
    expect((await call(base+"/"+sibling+"/tickets")).status).toBe(404);
    expect((await call(base+"/"+foreign+"/tickets")).status).toBe(404);
    expect((await call(base,"pm_space_service_"+"0".repeat(64))).status).toBe(401);
    expect((await call(base+"/"+project+"/tickets",fixtureKey,"PATCH")).status).toBe(503);
    expect((await call("/api/projects")).status).toBe(503);
  });

  it("actual pm_space_service role has no table, verifier, human helper, or write rights", async () => {
    const sql=serviceSql();
    await withAccount(account,async()=>{
      expect((await sql`SELECT current_user AS role`)[0]?.role).toBe("pm_space_service");
      await expect(sql`SELECT * FROM projects`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT token_hash FROM space_service_credentials`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT * FROM account_for_space_service_token('fixture')`).rejects.toThrow(/permission denied/);
      await expect(sql`SELECT pm_space_project_allowed(${account}::uuid,${project},false)`).rejects.toThrow(/permission denied/);
      await expect(sql`UPDATE projects SET name='Denied' WHERE id=${project}`).rejects.toThrow(/permission denied/);
      expect((await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).map(r=>r.id)).toEqual([project]);
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${siblingSpace}::uuid,${credentialId}::uuid,11,0)`).toEqual([]);
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${crypto.randomUUID()}::uuid,11,0)`).toEqual([]);
    });
    await withAccount(foreignAccount,async()=>{
      expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).toEqual([]);
    });
    // Same scoped pool returns to its ordinary account role and retains the
    // preexisting account-only behavior; no service role/context survives a
    // transaction boundary.
    await withAccount(account,async()=>{
      const ordinary=getSql(appUrl);
      expect((await ordinary`SELECT current_user AS role`)[0]?.role).toBe("pm_app");
      expect((await ordinary`SELECT id FROM projects WHERE id IN (${project},${sibling}) ORDER BY id`).map(r=>r.id).sort()).toEqual([project,sibling].sort());
    });
    await expect(getSystemSql(appUrl)`SELECT token_hash FROM space_service_credentials`).rejects.toThrow(/permission denied/);
  });

  it("official Better Auth key plugin interoperates with loopback PostgreSQL and explicit restricted service binding without legacy authorization",async()=>{
    // Dedicated ephemeral fixture schema. This is not a product migration.
    // The plugin instance is unmounted; the ordinary runtime has no plugin
    // create/verify paths, and the two sets of tables/credentials stay apart.
    const schema="space_plugin_fixture_"+crypto.randomUUID().replaceAll("-","");
    await db.query(`CREATE SCHEMA "${schema}"`);
    const options="-c search_path="+schema;
    const migrationPool=new pg.Pool({connectionString:adminUrl,options,max:1});
    const runtimePool=new pg.Pool({connectionString:appUrl,options,max:1});
    try {
      const plan=await getMigrations(pluginOptions(migrationPool));
      expect(plan.toBeCreated.map(t=>t.table)).toContain("apikey");
      expect(plan.unsafeChanges).toEqual([]);
      await plan.runMigrations();
      await db.query(`CREATE TABLE "${schema}".scope_binding (
        plugin_key_id text PRIMARY KEY REFERENCES "${schema}".apikey(id),
        account_id uuid NOT NULL, space_id uuid NOT NULL, principal_id uuid NOT NULL, credential_id uuid NOT NULL,
        owner_reference text NOT NULL, active boolean NOT NULL DEFAULT true,
        FOREIGN KEY(account_id,credential_id) REFERENCES public.space_service_credentials(account_id,id),
        FOREIGN KEY(account_id,space_id,principal_id) REFERENCES public.space_service_grants(account_id,space_id,principal_id)
      )`);
      await db.query(`GRANT USAGE ON SCHEMA "${schema}" TO pm_app; GRANT SELECT,INSERT,UPDATE,DELETE ON "${schema}".apikey TO pm_app; GRANT SELECT ON "${schema}".scope_binding TO pm_app`);
      expect((await runtimePool.query("SELECT current_user AS role, current_schema() AS schema")).rows[0]).toEqual({role:"pm_app",schema});
      const ownerReference="synthetic-managing-owner";
      const instance=syntheticPluginAdapter(runtimePool,async keyId=>{
        const {rows}=await runtimePool.query(`SELECT plugin_key_id,account_id,space_id,principal_id,credential_id,owner_reference,active
          FROM scope_binding WHERE plugin_key_id=$1`,[keyId]);
        if(rows.length!==1)return null;
        const row=rows[0];
        return {keyId:row.plugin_key_id,account:row.account_id,spaceId:row.space_id,principalId:row.principal_id,
          credentialId:row.credential_id,ownerReference:row.owner_reference,active:row.active,capabilities:["read"]};
      });
      const minted=await instance.issue(ownerReference,"restricted synthetic fixture");
      const normal=await instance.auth.api.verifyApiKey({body:{configId:pluginConfig,key:minted.key,permissions:{space:["read"]}}});
      expect(normal.valid).toBe(true);
      // Key bytes/verification digest must never be output; compare only
      // booleans. Plugin's official verifier hash is distinct from the REST
      // verifier table; no fallback or duplicate key registration.
      const stored=(await runtimePool.query('SELECT key,start,enabled,"requestCount","lastRequest" FROM apikey WHERE id=$1',[minted.id])).rows[0];
      expect(typeof stored.key==="string"&&stored.key!==minted.key&&stored.key.length>=32).toBe(true);
      expect(typeof stored.start==="string"&&minted.key.startsWith(stored.start)&&stored.start.length<minted.key.length).toBe(true);
      expect(Number(stored.requestCount)>0&&stored.lastRequest instanceof Date).toBe(true);
      expect(await instance.resolve(minted.key,account,spaceId,"read")).toBeNull();
      await db.query(`INSERT INTO "${schema}".scope_binding(plugin_key_id,account_id,space_id,principal_id,credential_id,owner_reference) VALUES($1,$2,$3,$4,$5,$6)`,[minted.id,account,spaceId,principalId,credentialId,ownerReference]);
      const scope=await instance.resolve(minted.key,account,spaceId,"read");
      expect(scope).toEqual({account,spaceId,principalId,credentialId,ownerReference});
      expect(await instance.resolve(minted.key,foreignAccount,spaceId,"read")).toBeNull();
      expect(await instance.resolve(minted.key,account,siblingSpace,"read")).toBeNull();
      expect(await instance.resolve(minted.key,account,spaceId,"write")).toBeNull();
      expect(await instance.auth.api.getSession({headers:new Headers({"x-api-key":minted.key})})).toBeNull();
      await expect(runtimePool.query("UPDATE scope_binding SET active=false")).rejects.toThrow(/permission denied/);
      expect((await call(base,minted.key)).status).toBe(401); // cannot use existing REST paths
      expect((await call("/api/projects",minted.key)).status).toBe(503); // closed fence
      async function readProject(){
        if(!scope)throw Error("Synthetic key scope absent");
        return withAccount(scope.account,()=>getSql(appUrl,{kind:"service",spaceId:scope.spaceId,credentialId:scope.credentialId})`SELECT id FROM pm_space_service_project_rows(${scope.account}::uuid,${scope.spaceId}::uuid,${scope.credentialId}::uuid,11,0)`);
      }
      expect((await readProject()).map(r=>r.id)).toEqual([project]);
      await db.query("UPDATE space_service_credentials SET revoked_at=now() WHERE account_id=$1 AND id=$2",[account,credentialId]);
      try {expect(await readProject()).toEqual([]);} // grant/credential check atomically repeated by exact restricted reader
      finally {await db.query("UPDATE space_service_credentials SET revoked_at=NULL WHERE account_id=$1 AND id=$2",[account,credentialId]);}
      await db.query(`UPDATE "${schema}".scope_binding SET active=false WHERE plugin_key_id=$1`,[minted.id]);
      expect(await instance.resolve(minted.key,account,spaceId,"read")).toBeNull();
      await db.query(`UPDATE "${schema}".scope_binding SET active=true WHERE plugin_key_id=$1`,[minted.id]);
      await instance.auth.api.updateApiKey({body:{configId:pluginConfig,keyId:minted.id,userId:ownerReference,enabled:false}});
      expect(await instance.resolve(minted.key,account,spaceId,"read")).toBeNull();
    } finally {
      await runtimePool.end();
      await migrationPool.end();
      await db.query(`DROP SCHEMA "${schema}" CASCADE`);
    }
  });

  it("actual official plugin runtime is independently scoped, restricted and off by default; grant revoke cannot resurrect keys",async()=>{
    const env:Env={DATABASE_URL:appUrl,SITE_ORIGIN:origin,AUTH_SECRET:"synthetic-fixture-not-a-real-secret",
      ACCOUNTS_ENABLED:"true",PRIVATE_SPACE_REHEARSAL_FENCE_ENABLED:"true",PRIVATE_SPACE_METADATA_ENABLED:"true",
      PRIVATE_SPACE_PROJECTS_ENABLED:"true",PRIVATE_SPACE_NATIVE_TICKETS_ENABLED:"true",PRIVATE_SPACE_SERVICE_READS_ENABLED:"true",
      PRIVATE_SPACE_BETTER_AUTH_KEYS_ENABLED:"true",PRIVATE_SPACE_SERVICE_MCP_ENABLED:"true"};
    // Only the migration-owner test fixture creates synthetic keys. The
    // actual resolver runs through the official dedicated restricted pool;
    // no runtime issuance or backfill path exists.
    const fixturePool=new pg.Pool({connectionString:adminUrl,options:"-c search_path=pm_space_plugin,pg_catalog",max:1});
    const ownerRef="synthetic-official-owner";
    const idsToClean:string[]=[];
    async function issue(target:string){
      const auth=betterAuth(await officialSpaceKeyOptions(fixturePool,env.AUTH_SECRET!,origin));
      const result=await auth.api.createApiKey({body:{configId:OFFICIAL_SPACE_KEY_CONFIG,userId:ownerRef,name:"Synthetic runtime",expiresIn:86400,permissions:{space:["read"]}}});
      idsToClean.push(result.id);
      await db.query("INSERT INTO public.space_plugin_bindings(account_id,space_id,principal_id,plugin_key_id,owner_reference) VALUES($1,$2,$3,$4,$5)",[account,target,principalId,result.id,ownerRef]);
      return result;
    }
    try{
      resetIsolationCheckForTests();
      expect(await databaseEnforcesIsolation(env)).toBe(true);
      const keyA=await issue(spaceId), keyB=await issue(siblingSpace);
      await expect(db.query("UPDATE pm_space_plugin.apikey SET metadata='{}' WHERE id=$1",[keyA.id])).rejects.toThrow(/apikey_metadata_check/);
      expect((await call(base,keyA.key)).status).toBe(401); // new flag omitted
      const result=await call(base,keyA.key,"GET",env);
      expect(result.status).toBe(200);
      expect((await result.json() as {projects:{id:string}[]}).projects.map(r=>r.id)).toEqual([project]);
      const scope=await resolveOfficialSpaceKey(env,keyA.key);
      expect(scope).toEqual({account,spaceId,principalId,pluginKeyId:keyA.id});
      expect((await call(base.replace(account,foreignAccount),keyA.key,"GET",env)).status).toBe(404);
      expect((await call(base.replace(spaceId,siblingSpace),keyA.key,"GET",env)).status).toBe(404);
      expect((await call(base+"/"+sibling+"/tickets",keyA.key,"GET",env)).status).toBe(404);
      const tickets=await call(base+"/"+project+"/tickets",keyA.key,"GET",env);
      expect((await tickets.json() as {tickets:{key:string}[]}).tickets.map(t=>t.key)).toEqual([`PRJ-${nums[0]}`]);
      const rpc=await worker.fetch(new Request(origin+base.replace("/projects","/mcp"),{method:"POST",headers:{authorization:"Bearer "+keyA.key,
        accept:"application/json, text/event-stream","content-type":"application/json","mcp-protocol-version":"2025-11-25",origin},
        body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"space_list_projects"}})}),env);
      expect(rpc.status).toBe(200);
      const rpcBody=await rpc.json() as {result:{content:{text:string}[]}};
      expect(JSON.parse(rpcBody.result.content[0]!.text).projects.map((p:{id:string})=>p.id)).toEqual([project]);
      await expect(getSystemSql(appUrl)`SELECT * FROM public.space_plugin_bindings`).rejects.toThrow(/permission denied/);
      await expect(getSystemSql(appUrl)`SELECT key FROM pm_space_plugin.apikey`).rejects.toThrow(/permission denied/);
      const read=getSql(appUrl,{kind:"plugin",spaceId,pluginKeyId:keyA.id});
      await withAccount(account,async()=>{
        expect((await read`SELECT current_user AS role`)[0]?.role).toBe("pm_space_plugin_reader");
        await expect(read`SELECT * FROM projects`).rejects.toThrow(/permission denied/);
        await expect(read`SELECT key FROM pm_space_plugin.apikey`).rejects.toThrow(/permission denied/);
        expect((await read`SELECT id FROM public.pm_space_plugin_project_rows(${account}::uuid,${spaceId}::uuid,${keyA.id},11,0)`).map(r=>r.id)).toEqual([project]);
      });
      // The existing retirement trigger must share the binding's transaction.
      // A rolled-back synthetic revoke must neither disable the verifier nor
      // leave the binding marked revoked. No additional key is created.
      await db.query("BEGIN");
      try {
        await db.query("UPDATE public.space_plugin_bindings SET revoked_at=now() WHERE plugin_key_id=$1",[keyA.id]);
        const retired=(await db.query("SELECT NOT enabled AS retired FROM pm_space_plugin.apikey WHERE id=$1",[keyA.id])).rows[0];
        expect(retired?.retired).toBe(true);
        const binding=(await db.query("SELECT revoked_at IS NOT NULL AS revoked FROM public.space_plugin_bindings WHERE plugin_key_id=$1",[keyA.id])).rows[0];
        expect(binding?.revoked).toBe(true);
      } finally { await db.query("ROLLBACK"); }
      expect((await db.query("SELECT enabled FROM pm_space_plugin.apikey WHERE id=$1",[keyA.id])).rows[0].enabled).toBe(true);
      expect((await db.query("SELECT revoked_at IS NULL AS active FROM public.space_plugin_bindings WHERE plugin_key_id=$1",[keyA.id])).rows[0].active).toBe(true);
      expect((await call(base,keyA.key,"GET",env)).status).toBe(200);
      // Revoke after the verifier resolved: the same resource statement must
      // now reject the cached scope. No legacy key row is touched.
      await db.query("UPDATE public.space_plugin_bindings SET revoked_at=now() WHERE plugin_key_id=$1",[keyA.id]);
      await withAccount(account,async()=>expect(await read`SELECT id FROM public.pm_space_plugin_project_rows(${account}::uuid,${spaceId}::uuid,${keyA.id},11,0)`).toEqual([]));
      expect((await call(base,keyA.key,"GET",env)).status).toBe(401);
      expect((await db.query("SELECT enabled FROM pm_space_plugin.apikey WHERE id=$1",[keyA.id])).rows[0].enabled).toBe(false);
      await expect(db.query("UPDATE public.space_plugin_bindings SET space_id=$1 WHERE plugin_key_id=$2",[siblingSpace,keyA.id])).rejects.toThrow(/immutable/);
      const siblingBase=base.replace(spaceId,siblingSpace);
      expect((await call(siblingBase,keyB.key,"GET",env)).status).toBe(200);
      await db.query("DELETE FROM public.space_service_grants WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,siblingSpace,principalId]);
      expect((await db.query("SELECT enabled FROM pm_space_plugin.apikey WHERE id=$1",[keyB.id])).rows[0].enabled).toBe(false);
      await db.query("INSERT INTO public.space_service_grants(account_id,space_id,principal_id,capabilities) VALUES($1,$2,$3,ARRAY['read'])",[account,siblingSpace,principalId]);
      expect((await call(siblingBase,keyB.key,"GET",env)).status).toBe(401);
      expect((await call(base,fixtureKey,"GET",env)).status).toBe(200); // unchanged legacy synthetic key
    }finally{
      await fixturePool.end();
      await db.query("DELETE FROM public.space_plugin_bindings WHERE plugin_key_id=ANY($1::text[])",[idsToClean]);
      await db.query("DELETE FROM pm_space_plugin.apikey WHERE id=ANY($1::text[])",[idsToClean]);
    }
  });
  it("official plugin store drift fails the account gate, including unauthorized key or binding writes and trigger loss",async()=>{
    const env={DATABASE_URL:appUrl} as Env;
    for(const [breakSql,restoreSql] of [
      ['GRANT UPDATE (enabled) ON pm_space_plugin.apikey TO pm_space_plugin_issuer','REVOKE UPDATE (enabled) ON pm_space_plugin.apikey FROM pm_space_plugin_issuer'],
      ['ALTER TABLE pm_space_plugin.apikey DISABLE TRIGGER plugin_key_bind_on_issue','ALTER TABLE pm_space_plugin.apikey ENABLE TRIGGER plugin_key_bind_on_issue'],
      ['GRANT SELECT ON public.space_plugin_bindings TO pm_space_plugin_issuer','REVOKE SELECT ON public.space_plugin_bindings FROM pm_space_plugin_issuer'],
      ['GRANT UPDATE (enabled) ON pm_space_plugin.apikey TO pm_space_plugin_verifier','REVOKE UPDATE (enabled) ON pm_space_plugin.apikey FROM pm_space_plugin_verifier'],
      ['GRANT SELECT ON public.space_plugin_bindings TO pm_app','REVOKE SELECT ON public.space_plugin_bindings FROM pm_app'],
      ['ALTER TABLE public.space_plugin_bindings DISABLE TRIGGER space_plugin_binding_retire','ALTER TABLE public.space_plugin_bindings ENABLE TRIGGER space_plugin_binding_retire'],
      ['ALTER TABLE pm_space_plugin.apikey ADD COLUMN fixture_extra text','ALTER TABLE pm_space_plugin.apikey DROP COLUMN fixture_extra'],
      ['ALTER TABLE pm_space_plugin.apikey DROP CONSTRAINT apikey_metadata_check',"ALTER TABLE pm_space_plugin.apikey ADD CONSTRAINT apikey_metadata_check CHECK(metadata IS NULL OR metadata='null')"],
    ]){
      await db.query(breakSql!);resetIsolationCheckForTests();
      try{expect(await databaseEnforcesIsolation(env)).toBe(false);}
      finally{await db.query(restoreSql!);resetIsolationCheckForTests();}
      expect(await databaseEnforcesIsolation(env)).toBe(true);
    }
  });

  it("reauthorizes within every read after revocation, expiry, disable, grant change, and mapping removal", async () => {
    const sql=serviceSql();
    async function denied() {
      expect((await call()).status).toBe(401);
      await withAccount(account,async()=>expect(await sql`SELECT id FROM pm_space_service_project_rows(${account}::uuid,${spaceId}::uuid,${credentialId}::uuid,11,0)`).toEqual([]));
    }
    await db.query("UPDATE space_service_credentials SET revoked_at=now() WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await denied();
    await db.query("UPDATE space_service_credentials SET revoked_at=NULL,created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await denied();
    await db.query("UPDATE space_service_credentials SET expires_at=now()+interval '1 day' WHERE account_id=$1 AND id=$2",[account,credentialId]);
    await db.query("UPDATE space_service_principals SET disabled_at=now() WHERE account_id=$1 AND id=$2",[account,principalId]);
    await denied();
    await db.query("UPDATE space_service_principals SET disabled_at=NULL WHERE account_id=$1 AND id=$2",[account,principalId]);
    await db.query("UPDATE space_service_grants SET capabilities=ARRAY['write'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await denied();
    await db.query("UPDATE space_service_grants SET capabilities=ARRAY['read'] WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await db.query("DELETE FROM space_project_assignments WHERE account_id=$1 AND project_id=$2",[account,project]);
    expect((await call(base+"/"+project+"/tickets")).status).toBe(404);
    expect(await (await call()).json()).toEqual({projects:[],nextOffset:null});
    await db.query("DELETE FROM space_service_grants WHERE account_id=$1 AND space_id=$2 AND principal_id=$3",[account,spaceId,principalId]);
    await denied();
    // Deleting a grant cascades only its credential: regranting cannot
    // accidentally resurrect previously issued service access.
    await db.query("INSERT INTO space_service_grants(account_id,space_id,principal_id,capabilities) VALUES ($1,$2,$3,ARRAY['read'])",[account,spaceId,principalId]);
    await denied();
  });
});

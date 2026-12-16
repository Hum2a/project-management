// Offline, disposable cluster only. No HTTP handler or backup files.
import pg from "pg";
import { identifier, tenant } from "./policy.ts";
import { localDatabase } from "./local-jobs.ts";

export interface Scope { company:string; space:string; operator:string }
type Snapshot = { content:string; sha256:string };
const scopeWhere = "company=$1 and space=$2";
const tables = ["records","edges","provenance","binary_files"] as const;

async function transaction<T>(scope:Scope, action:string, apply:boolean,
  work:(db:pg.Client,ids:string[])=>Promise<T>) {
  localDatabase(scope.operator,"postgres");
  const ids = [identifier(scope.company),identifier(scope.space)];
  const db = new pg.Client(scope.operator);
  await db.connect();
  try {
    await db.query("begin");
    await db.query("set local time zone 'UTC'");
    await db.query("set local lock_timeout='5s'");
    await tenant(db,scope.company,scope.space);
    await db.query("select pg_advisory_xact_lock(hashtextextended($1::text||$2::text,0))",ids);
    if (!(await db.query(`select 1 from recovery_policy where ${scopeWhere}
      and current_database()='pm_rehearsal' and inet_server_addr()='127.0.0.1' for update`,ids)).rowCount) {
      throw Error("Missing rehearsal policy");
    }
    const result = await work(db,ids);
    await db.query("insert into events(company,space,actor,operation) values($1,$2,'operator',$3)",[...ids,action]);
    await db.query(apply?"commit":"rollback");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally { await db.end(); }
}

async function digest(content:string) {
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(content));
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
}

async function snapshot(db:pg.Client,ids:string[]):Promise<Snapshot> {
  const rows:Record<string,unknown> = {};
  for (const table of tables) {
    // Preserve timestamp precision and bytea encoding without a JS type roundtrip.
    const result = await db.query(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]')::text as data
      from ${table} t where ${scopeWhere}`,ids);
    rows[table] = result.rows[0].data;
  }
  const content = JSON.stringify({version:1,ids,rows});
  return {content,sha256:await digest(content)};
}

export function capture(scope:Scope) {
  return transaction(scope,"recovery.capture",true,snapshot);
}

export function contain(scope:Scope) {
  return transaction(scope,"recovery.contain",true,async(db,ids)=>{
    await db.query(`update recovery_policy set quarantined=true where ${scopeWhere}`,ids);
    await db.query(`delete from "session" where "userId" in (select person from memberships where ${scopeWhere})`,ids);
    await db.query(`update credentials set revoked=true where company=$1 and id in
      (select credential from key_permissions where ${scopeWhere})`,ids);
    await db.query(`delete from agent_permissions where ${scopeWhere}`,ids);
    await db.query(`delete from digest_leases where ${scopeWhere}`,ids);
    await db.query(`update connections set active=false where ${scopeWhere}`,ids);
    await db.query(`update import_sources set active=false where ${scopeWhere}`,ids);
    await db.query(`with gone as (delete from publications where ${scopeWhere} returning slug)
      delete from public_summaries where slug in (select slug from gone)`,ids);
  });
}

// Retention and restore are offline operations. Holds and references from
// retained children block deletion rather than silently removing dependents.
export function retain(scope:Scope,apply=false) {
  return transaction(scope,"recovery.retention",apply,async(db,ids)=>{
    const policy = await db.query(`select keep_days from recovery_policy where ${scopeWhere}
      and quarantined and not legal_hold`,ids);
    if (!policy.rowCount || (await db.query(`select 1 from import_sources where ${scopeWhere}
      and archive_root is not null limit 1`,ids)).rowCount) throw Error("Retention blocked");
    const args = [...ids,policy.rows[0].keep_days];
    await db.query(`delete from edges where ${scopeWhere} and (origin in
      (select id from records where ${scopeWhere} and created<now()-make_interval(days=>$3))
      or destination in (select id from records where ${scopeWhere} and created<now()-make_interval(days=>$3)))`,args);
    const records = await db.query(`delete from records where ${scopeWhere} and created<now()-make_interval(days=>$3)`,args);
    const receipts = await db.query(`delete from incoming where ${scopeWhere} and received<now()-make_interval(days=>$3)`,args);
    return {records:records.rowCount,receipts:receipts.rowCount};
  });
}

export function restore(scope:Scope,content:string,trustedHash:string) {
  return transaction(scope,"recovery.restore",true,async(db,ids)=>{
    if (await digest(content)!==trustedHash) throw Error("Checksum mismatch");
    const archive = JSON.parse(content);
    if (archive.version!==1 || JSON.stringify(archive.ids)!==JSON.stringify(ids)) throw Error("Scope mismatch");
    if (!(await db.query(`select 1 from recovery_policy where ${scopeWhere} and quarantined`,ids)).rowCount ||
        (await db.query(`select 1 from records where ${scopeWhere} limit 1`,ids)).rowCount) {
      throw Error("Expected empty quarantined space");
    }
    // An older same-space capture must never recreate a relocated record.
    if ((await db.query(`select 1 from record_locations l join jsonb_to_recordset($3::jsonb) r(id text)
      on r.id=l.id where l.company=$1 and l.space<>$2`,[...ids,archive.rows.records])).rowCount) {
      throw Error("A record moved after capture");
    }
    for (const table of tables) {
      const columns = table==="binary_files" ? "company,space,record,payload" : "*";
      const insert = table==="binary_files" ? "binary_files(company,space,record,payload)" : table;
      await db.query(`insert into ${insert} select ${columns}
        from jsonb_populate_recordset(null::${table},$3::jsonb) where ${scopeWhere}`,[...ids,archive.rows[table]]);
    }
    if ((await snapshot(db,ids)).sha256!==trustedHash) throw Error("Restored content mismatch");
  });
}

// Offline only. No API route, provider fetch, asset fetch or legacy credentials.
import type pg from "pg";
import { githubExcludeRepos, githubRepoExcluded } from "@pm/core";
import { approved, checksum, fingerprint, inspectArchive, type Archive, type Entry, type Edge } from "./archive.ts";
import { field, requireOpen, requireRole, tenant, uuid } from "./policy.ts";

type Row = {id:string; kind:string; title:string; body:string; parent?:string; created:string; upstream:string};
type Reference = {from:string; to:string; upstream:string; type:string; approved:boolean};
export interface Project {
  company:string; space:string; provider:"github"|"linear"|"native"; authority:string;
  scope:string; project:string; records:Row[]; links:Reference[]; errors:unknown[];
}
function requireValid(ok:unknown): asserts ok {
  if (!ok) throw Error("Snapshot rejected");
}
function shape(row:object, fields:string) {
  requireValid(row && typeof row==="object" && !Array.isArray(row) && Object.keys(row).every(k=>fields.split(" ").includes(k)));
}
function identity(s:string) {
  requireValid(typeof s==="string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,79}$/.test(s));
  return s;
}
function canonical(s:string) {
  requireValid(typeof s==="string" && uuid.test(s));
  return s;
}
function chunks<T>(rows:T[]) {
  const parts:T[][] = [];
  for (let i=0;i<rows.length;i+=100) parts.push(rows.slice(i,i+100));
  return parts;
}

export type Source = Pick<Project,"provider"|"authority"|"scope"|"project">;

export function sourceKey(p:Source) {
  requireValid(typeof p.scope==="string" && typeof p.authority==="string");
  if (p.provider==="github") {
    requireValid(/^[1-9][0-9]{0,19}$/.test(p.authority) &&
      /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_.-]*$/.test(p.scope) && !p.scope.endsWith(".git") && !p.scope.endsWith(".") && !p.scope.includes("..") && p.scope.length<=140);
    const [owner,repo] = p.scope.split("/");
    requireValid(!githubRepoExcluded(owner!,repo!,githubExcludeRepos(undefined)));
  } else {
    canonical(p.authority);
    requireValid((p.provider==="linear" && /^[a-z0-9][a-z0-9-]*$/.test(p.scope)) ||
      (p.provider==="native" && p.scope===p.authority));
  }
  return p.provider+":"+p.authority+"/"+identity(p.project);
}

export async function prepare(p:Project) {
  shape(p,"company space provider authority scope project records links errors");
  const company = canonical(p.company), space = canonical(p.space);
  requireValid(Array.isArray(p.errors) && !p.errors.length);
  const upstream = sourceKey(p);
  const source = (await checksum(upstream)).slice(0,32);
  const scope = p.scope;
  requireValid(Array.isArray(p.records) && p.records.length<=2000 && Array.isArray(p.links) && p.links.length<=4000);
  const ids = new Map<string,string>();
  for (const row of p.records) {
    shape(row,"id kind title body parent created upstream");
    requireValid(row.upstream===upstream && !ids.has(identity(row.id)));
    ids.set(row.id,"import:"+source+":"+(await checksum(row.id)).slice(0,32));
  }
  const root = ids.get(p.project);
  requireValid(root);
  const issues = new Set(p.records.filter(r=>r.kind==="issue").map(r=>r.id));
  const entries:Entry[] = p.records.map(row=>{
    requireValid(row.id===p.project ? row.kind==="project" && row.parent===undefined :
      row.kind==="issue" ? row.parent===p.project :
      ["comment","history"].includes(row.kind) && typeof row.parent==="string" && issues.has(row.parent));
    requireValid(typeof row.created==="string" && new Date(row.created).toISOString()===row.created &&
      field(row.title)===row.title && field(row.body,12000)===row.body);
    return {id:ids.get(row.id)!,external:row.id,kind:row.kind,title:row.title,body:row.body,
      parent:row.parent ? ids.get(row.parent)! : null,created:row.created};
  });
  const rank = (r:Entry)=>r.kind==="project"?0:r.kind==="issue"?1:2;
  entries.sort((a,b)=>rank(a)-rank(b) || a.id.localeCompare(b.id));
  const unique = new Map<string,Edge>();
  let withheld = 0;
  for (const link of p.links) {
    shape(link,"from to upstream type approved");
    requireValid(typeof link.from==="string" && typeof link.to==="string" && typeof link.type==="string" &&
      typeof link.upstream==="string" && typeof link.approved==="boolean");
    const origin = ids.get(link.from), destination = ids.get(link.to);
    if (link.approved!==true || link.type!=="references" || link.upstream!==upstream ||
        !origin || !destination || origin===destination) { withheld++; continue; }
    unique.set(origin+"/"+destination,{origin,destination});
  }
  const edges = [...unique.values()];
  const meta = {company,space,source,scope,upstream,root};
  const archive:Archive = {...meta,digest:await fingerprint(meta,entries,edges)};
  // Include even discarded links in the private checkpoint, never the DB.
  const linkHash = await checksum(p.links.map(l=>JSON.stringify([l.from,l.to,l.type,l.upstream,l.approved])).sort());
  return {archive,entries,edges,linkHash,withheld,duplicates:p.links.length-withheld-edges.length};
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

async function reconcile(db:pg.Client,{archive:a,entries,edges}:Prepared) {
  const scope = [a.company,a.space];
  await tenant(db,a.company,a.space);
  await requireOpen(db,a.company,a.space);
  requireValid(await approved(db,a,true));
  const key = [...scope,a.source,a.upstream];
  const existing = await db.query(`select archive_root,digest,scope,active from import_sources
    where company=$1 and space=$2 and source=$3 and upstream=$4`,key);
  if (existing.rowCount) {
    const row = existing.rows[0];
    requireValid(!row.active && row.archive_root===a.root && row.digest===a.digest && row.scope===a.scope);
  } else {
    // No conflict-ignore repairs. A partial previous application is an error.
    for (const group of chunks(entries)) {
      await db.query(`insert into records(company,space,id,kind,title,body,parent,created,author)
        select $1,$2,id,kind,title,body,parent,created,'import' from jsonb_to_recordset($3::jsonb)
        as r(id text,kind text,title text,body text,parent text,created timestamptz)`,[...scope,JSON.stringify(group)]);
    }
    await db.query(`insert into import_sources(company,space,source,upstream,archive_root,digest,scope)
      values($1,$2,$3,$4,$5,$6,$7)`,[...key,a.root,a.digest,a.scope]);
    for (const group of chunks(entries)) {
      await db.query(`insert into provenance(company,space,source,upstream,external_id,record,checksum)
        select $1,$2,$3,$4,x.external,r.id,sha256(convert_to(jsonb_build_array(
          r.title,r.body,r.kind,r.parent,extract(epoch from r.created))::text,'UTF8'))
        from jsonb_to_recordset($5::jsonb) as x(id text,external text)
        join records r on r.company=$1 and r.space=$2 and r.id=x.id`,[...key,JSON.stringify(group)]);
    }
    for (const group of chunks(edges)) {
      await db.query(`insert into edges(company,space,origin,destination)
        select $1,$2,origin,destination from jsonb_to_recordset($3::jsonb)
        as e(origin text,destination text)`,[...scope,JSON.stringify(group)]);
    }
  }
  const check = await inspectArchive(db,a);
  requireValid(check.intact && check.entries.length===entries.length && check.links.length===edges.length);
  return Boolean(existing.rowCount);
}

// All chunks share one serializable transaction. A failure even in the last
// project rolls back every preceding project in this company manifest.
export async function manifest(input:Project[]) {
  requireValid(Array.isArray(input) && input.length>0 && input.length<=2000);
  const plans:Prepared[] = [];
  for (const p of input) plans.push(await prepare(p));
  requireValid(new Set(plans.map(p=>p.archive.company)).size===1 &&
    new Set(plans.map(p=>p.archive.upstream)).size===plans.length);
  plans.sort((a,b)=>a.archive.source.localeCompare(b.archive.source));
  return plans;
}

export function stageCheckpoint(plans:Prepared[]) {
  return checksum(plans.map(p=>[p.archive,p.linkHash,p.withheld,p.duplicates]));
}

export async function stage(db:pg.Client, input:Project[], expected?:string) {
  const plans = await manifest(input);
  const checkpoint = await stageCheckpoint(plans);
  requireValid(expected===undefined || expected===checkpoint);
  await requireRole(db,"pm_import");
  const company = plans[0]!.archive.company;
  // Direct connection only. Acquire before BEGIN so a queued change cannot
  // leave the loader with an old SERIALIZABLE snapshot.
  requireValid((await db.query("select 1 where pg_try_advisory_lock(hashtextextended($1,202))",[company])).rowCount);
  try {
    await db.query("begin isolation level serializable");
    requireValid((await db.query(`select 1 where (current_database()='pm_rehearsal' and inet_server_addr()='127.0.0.1')
      or (current_database()='pm_private_staging' and exists(select from pg_stat_ssl where pid=pg_backend_pid() and ssl))`)).rowCount);
    await db.query("set local lock_timeout='5s'");
    let matched=0, records=0, links=0, withheld=0, duplicates=0;
    for (const group of chunks(plans)) {
      for (const p of group) {
        if (await reconcile(db,p)) matched++;
        records+=p.entries.length;
        links+=p.edges.length;
        withheld+=p.withheld;
        duplicates+=p.duplicates;
      }
    }
    // Earlier reviews may have expired while loading later chunks.
    for (const space of new Set(plans.map(p=>p.archive.space))) {
      await tenant(db,company,space);
      const targets=plans.filter(p=>p.archive.space===space).map(p=>p.archive.upstream);
      const live=await db.query(`select 1 from archive_reviews where company=$1 and space=$2 and upstream=any($3)
        and initial and active and verified<=clock_timestamp() and expires>clock_timestamp()
        and readers=(select readers from archive_audience)`,[company,space,targets]);
      requireValid(live.rowCount===targets.length);
    }
    await db.query("set constraints all immediate");
    await db.query(expected ? "commit" : "rollback");
    return {checkpoint,projects:plans.length,matched,inserted:expected?plans.length-matched:0,records,links,withheld,duplicates,rolledBack:!expected};
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.query("select pg_advisory_unlock(hashtextextended($1,202))",[company]);
  }
}

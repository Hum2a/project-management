// Local scheduler entry only. Deliberately absent from the deployed fetch/cron graph.
import pg from "pg";
import { identify, makeAuth } from "./auth.ts";
import { audit, Denied, identifier, permissions, requireRole, tenant } from "./policy.ts";
import type { Env } from "../env.ts";

export interface Job {
  enabled?: boolean;
  company: string;
  space: string;
  key: string;
  runtime: string;
  job: string;
}

export function localDatabase(url:string, role:"pm_job"|"pm_runtime"|"postgres") {
  if (!new RegExp("^postgresql://"+role+":[A-Za-z0-9_-]+@127\\.0\\.0\\.1:[0-9]+/pm_rehearsal$").test(url)) {
    throw new Denied(503);
  }
  return new URL(url).port;
}

async function phase<T>(job:Job, execute:(db:pg.Client,agent:string,key:string)=>Promise<T>) {
  if (job.enabled!==true || localDatabase(job.job,"pm_job")!==localDatabase(job.runtime,"pm_runtime")) throw new Denied(503);
  const company = identifier(job.company);
  const space = identifier(job.space);
  const pool = new pg.Pool({connectionString:job.runtime,max:2,connectionTimeoutMillis:3000});
  const writer = new pg.Client(job.job);
  try {
    const auth = makeAuth({PRIVATE_ORIGIN:"http://127.0.0.1",PRIVATE_AUTH_SECRET:crypto.randomUUID()+crypto.randomUUID()} as Env,pool);
    const actor = await identify(auth,new Headers({authorization:"Bearer "+job.key}));
    if (!actor?.key) throw new Denied(401);
    const guard = await pool.connect();
    try {
      await writer.connect();
      await requireRole(guard,"pm_runtime");
      await requireRole(writer,"pm_job");
      await guard.query("begin");
      // Hold the shared grant locks until the restricted writer commits.
      const actions = await permissions(guard,actor,company,space);
      if (!actions.has("read") || !actions.has("digest")) throw new Denied(403);
      await writer.query("begin");
      await writer.query("set local statement_timeout='3s'");
      await tenant(writer,company,space);
      const result = await execute(writer,actor.id,actor.key);
      await audit(guard,actor,company,space,"job.digest",result ? "processed" : "skipped");
      await writer.query("commit");
      await guard.query("commit");
      return result;
    } catch (error) {
      await guard.query("rollback");
      throw error;
    } finally { guard.release(); }
  } finally {
    await writer.end();
    await pool.end();
  }
}

// Database time defines the hourly slot. Stale handles cannot commit after reclamation.
export function claim(job:Job) {
  return phase(job,async (db,agent,key)=>{
    const {rows} = await db.query<{fence:string}>(`insert into digest_leases as l(company,space,agent,credential,slot,fence,expires)
      values($1,$2,$3,$4,date_trunc('hour',now(),'UTC'),gen_random_uuid(),now()+interval '1 minute')
      on conflict(company,space) do update set slot=excluded.slot,fence=excluded.fence,
        agent=excluded.agent,credential=excluded.credential,expires=excluded.expires,completed=false
      where (l.completed and l.slot<excluded.slot) or (not l.completed and l.expires<=clock_timestamp())
      returning fence`,[job.company,job.space,agent,key]);
    return rows[0]?.fence;
  });
}

export function finish(job:Job, fence:string) {
  return phase(job,async (db,agent,key)=>{
    const args = [job.company,job.space,identifier(fence),agent,key];
    const lease = await db.query(`update digest_leases set completed=true where company=$1 and space=$2
      and fence=$3 and agent=$4 and credential=$5 and not completed and expires>clock_timestamp() returning extract(epoch from slot)::bigint as epoch`,args);
    if (!lease.rowCount) throw new Denied(409);
    const id = "digest:"+lease.rows[0].epoch;
    await db.query(`insert into records(company,space,id,kind,title,body,author)
      select $1,$2,$3,'digest','Hourly issue count',count(*)::text,'job' from records
      where company=$1 and space=$2 and kind='issue'`,[job.company,job.space,id]);
    return id;
  });
}

export async function scheduled(job:Job) {
  if (job.enabled!==true) return "disabled";
  const fence = await claim(job);
  return fence ? finish(job,fence) : "skipped";
}

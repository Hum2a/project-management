import type pg from "pg";
import type { Actor } from "./auth.ts";

export class Denied extends Error {
  readonly status: number;
  constructor(status = 404) {
    super("denied");
    this.status = status;
  }
}

export const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function field(value: unknown, limit = 100): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0")) throw new Denied(400);
  return value.trim();
}
export function identifier(value: unknown) {
  const id = field(value);
  if (!uuid.test(id)) throw new Denied(400);
  return id;
}

// All scoped tables must still have forced RLS, even on a partially upgraded DB.
export async function requireRole(db: pg.ClientBase, expected: "pm_runtime" | "pm_import" | "pm_job") {
  const tables = ["records","connections","publications","edges","incoming","binary_files","import_sources","provenance","digest_leases","recovery_policy","record_locations","archive_reviews"];
  const verified = await db.query(`select 1 from pg_roles r
    where rolname=current_user and rolname=$1 and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
      and not has_database_privilege(current_user,current_database(),'CREATE')
      and not has_table_privilege(current_user,'connections','INSERT,DELETE,TRUNCATE')
      and not has_column_privilege(current_user,'connections','binding','UPDATE')
      and not has_table_privilege(current_user,'archive_authorities','INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege(current_user,'archive_reviews','INSERT,UPDATE,DELETE,TRUNCATE')
      and not has_table_privilege(current_user,'recovery_policy','INSERT,UPDATE,DELETE,TRUNCATE')
      and not exists(select from pg_auth_members where member=r.oid)
      and not has_schema_privilege(current_user,'public','CREATE')
      and (select count(*) from pg_class c where c.relnamespace='public'::regnamespace
        and c.relname=any($2) and c.relrowsecurity and c.relforcerowsecurity
        and not pg_has_role(current_user,c.relowner,'MEMBER'))=$3`,[expected,tables,tables.length]);
  if (!verified.rowCount) throw new Denied(503);
}

export async function budget(db: pg.PoolClient | pg.Pool, bucket: string, max: number, unit: "minute" | "hour" = "minute") {
  // The column is named minute; an hourly bucket stores the hour start under its own key.
  const key = unit === "minute" ? bucket : bucket + ":" + unit;
  const { rows } = await db.query(`insert into request_limits values ($1,date_trunc($2,now()),1)
    on conflict(bucket) do update set minute=excluded.minute,
      hits=case when request_limits.minute=excluded.minute then request_limits.hits+1 else 1 end
    returning hits`, [key, unit]);
  if (rows[0].hits > max) throw new Denied(429);
}

export async function tenant(db: pg.ClientBase, company: string, space: string) {
  await db.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)", [company, space]);
}

export async function requireOpen(db: pg.ClientBase, company:string, space:string) {
  await db.query("select pg_advisory_xact_lock_shared(hashtextextended($1::text||$2::text,0))",[company,space]);
  if ((await db.query("select 1 from recovery_policy where company=$1 and space=$2 and quarantined",
    [company,space])).rowCount) throw new Denied();
}

export async function permissions(db: pg.PoolClient, actor: Actor, company: string, space: string) {
  await tenant(db, company, space);
  await requireOpen(db,company,space);
  if (actor.key !== null) {
    const { rows } = await db.query(`select p.action from key_permissions p
      join credentials k on (p.company,p.agent,p.credential)=(k.company,k.agent,k.id)
      join agents a on (a.company,a.id)=(k.company,k.agent)
      join agent_permissions g on (g.company,g.space,g.agent,g.action)=(p.company,p.space,p.agent,p.action)
      where p.company=$1 and p.space=$2 and p.agent=$3 and p.credential=$4
      and a.active and not k.revoked and k.cutoff>now() for share of a,k,p,g`,
      [company,space,actor.id,actor.key]);
    if (!rows.length) throw new Denied();
    return new Set<string>(rows.map(row => row.action));
  }
  const { rows } = await db.query("select role from memberships where company=$1 and space=$2 and person=$3 for share",
    [company,space,actor.id]);
  if (!rows.length) throw new Denied();
  const actions = new Set(["read","queue","propose","files"]);
  if (rows[0].role !== "reader") actions.add("write");
  if (rows[0].role === "admin") for (const name of ["admin","export","source"]) actions.add(name);
  return actions;
}

export async function audit(db: pg.PoolClient, actor: Actor, company: string, space: string | null, operation: string, target?: string) {
  await db.query("insert into events(company,space,actor,credential,operation,target) values($1,$2,$3,$4,$5,$6)",
    [company,space,actor.id,actor.key,operation,target]);
}

// The offline loader takes the exclusive form before acquiring its snapshot.
// Never wait on a long batch inside a browser request.
export async function noImport(db:pg.ClientBase,company:string) {
  if (!(await db.query("select 1 where pg_try_advisory_xact_lock_shared(hashtextextended($1,202))",[company])).rowCount)
    throw new Denied(409);
}

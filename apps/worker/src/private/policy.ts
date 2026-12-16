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

export async function budget(db: pg.PoolClient, bucket: string, max: number) {
  const { rows } = await db.query(`insert into request_limits values ($1,date_trunc('minute',now()),1)
    on conflict(bucket) do update set minute=excluded.minute,
      hits=case when request_limits.minute=excluded.minute then request_limits.hits+1 else 1 end
    returning hits`, [bucket]);
  if (rows[0].hits > max) throw new Denied(429);
}

export async function tenant(db: pg.PoolClient, company: string, space: string) {
  await db.query("select set_config('pm.company',$1,true),set_config('pm.space',$2,true)", [company, space]);
}

export async function permissions(db: pg.PoolClient, actor: Actor, company: string, space: string) {
  await tenant(db, company, space);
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
  const actions = new Set(["read","queue","propose"]);
  if (rows[0].role !== "reader") actions.add("write");
  if (rows[0].role === "admin") for (const name of ["admin","export","source"]) actions.add(name);
  return actions;
}

export async function audit(db: pg.PoolClient, actor: Actor, company: string, space: string | null, operation: string, target?: string) {
  await db.query("insert into events(company,space,actor,credential,operation,target) values($1,$2,$3,$4,$5,$6)",
    [company,space,actor.id,actor.key,operation,target]);
}

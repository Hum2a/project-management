import type pg from "pg";
import { tenant } from "./policy.ts";

export interface Archive {
  company:string; space:string; source:string; upstream:string; scope:string; root:string; digest:string;
}
export interface Entry {
  id:string; external:string; kind:string; title:string; body:string; parent:string|null; created:string;
}
export interface Edge { origin:string; destination:string }

export async function checksum(value:unknown) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}

// Bind immutable identity and content, independently of row order and location.
// A move still requires separate, current approval for each audience.
export function fingerprint(a:Omit<Archive,"digest">, rows:Entry[], edges:Edge[]) {
  return checksum(["archive.v1",a.company,a.upstream,a.scope,a.source,a.root,
    rows.map(r=>JSON.stringify([r.id,r.external,r.kind,r.title,r.body,r.parent,r.created])).sort(),
    edges.map(e=>JSON.stringify([e.origin,e.destination])).sort()]);
}

export async function approved(db:pg.ClientBase, a:Archive, initial=false) {
  await tenant(db,a.company,a.space);
  const review = await db.query(`select 1 from archive_reviews
    where company=$1 and space=$2 and upstream=$3 and scope=$4 and digest=$5 and active
      and (not $6::boolean or initial) and verified<=clock_timestamp() and expires>clock_timestamp()
      and readers=(select readers from archive_audience)`,[a.company,a.space,a.upstream,a.scope,a.digest,initial]);
  return review.rowCount===1;
}

// Re-read the entire group, including both directions of every incident edge.
// Extra, missing, altered or externally linked rows invalidate the snapshot.
export async function inspectArchive(db:pg.ClientBase,a:Archive) {
  await tenant(db,a.company,a.space);
  const scope = [a.company,a.space];
  const entries = await db.query<Entry & {valid:boolean}>(`select r.id,p.external_id as external,r.title,r.kind,r.body,r.parent,
      to_char(r.created at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created,
      (r.author='import' and r.recipient is null and p.checksum=sha256(convert_to(jsonb_build_array(
        r.title,r.body,r.kind,r.parent,extract(epoch from r.created))::text,'UTF8'))) as valid
    from provenance p join records r on (r.company,r.space,r.id)=(p.company,p.space,p.record)
    where p.company=$1 and p.space=$2 and p.source=$3 and p.upstream=$4 order by r.id limit 2001`,
    [...scope,a.source,a.upstream]);
  const ids = entries.rows.map(r=>r.id);
  const args = [...scope,ids];
  const links = await db.query<Edge>(`select origin,destination from edges where company=$1 and space=$2
    and (origin=any($3) or destination=any($3)) limit 4001`,args);
  const extra = await db.query("select 1 from archive_extra_children where source=$1 limit 1",[a.source]);
  const intact = ids.length>0 && ids.length<=2000 && links.rows.length<=4000 && !extra.rowCount &&
    entries.rows.every(r=>r.valid) && await fingerprint(a,entries.rows,links.rows)===a.digest;
  return {intact, entries:entries.rows, links:links.rows};
}

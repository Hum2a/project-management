import type pg from "pg";
import { approved, inspectArchive, type Archive } from "./archive.ts";
import type { Actor } from "./auth.ts";
import type { Input } from "./control.ts";
import { audit, Denied, field, identifier, noImport, permissions, tenant, uuid } from "./policy.ts";

// Called inside the normal request transaction. Account controls take the same
// company lock, so grants cannot change between review and the actual UPDATE.
export async function moveProject(db:pg.PoolClient, actor:Actor, company:string, space:string, op:string, input:Input) {
  if (actor.key!==null) throw new Denied();
  const owner = await db.query(`select 1 from companies c join people p on c.id=p.company
    where c.id=$1 and p.person=$2 and p.role='owner' for update of c,p`,[company,actor.id]);
  if (!owner.rowCount) throw new Denied();
  // All ordinary record writers hold the shared form of these locks. Lock
  // before inspecting children, links, approvals and destination conflicts.
  if (op!=="GET destinations") {
    await noImport(db,company);
    const target = identifier(input.destination);
    for (const scope of [space,target].sort()) {
      await db.query("select pg_advisory_xact_lock(hashtextextended($1::text||$2::text,0))",[company,scope]);
    }
  }
  if (!(await permissions(db,actor,company,space)).has("admin")) throw new Denied();
  if (op==="GET destinations") {
    const candidates = await db.query(`select s.id,s.name from spaces s join memberships m on s.company=m.company and s.id=m.space
      where s.company=$1 and s.id<>$2 and m.person=$3 and m.role='admin' order by s.name,s.id`,[company,space,actor.id]);
    const spaces = [];
    for (const candidate of candidates.rows) {
      await tenant(db,company,candidate.id);
      if (!(await db.query("select 1 from recovery_policy where company=$1 and space=$2 and quarantined",
        [company,candidate.id])).rowCount) spaces.push(candidate);
    }
    return {spaces};
  }
  const destination = identifier(input.destination);
  const id = field(input.id);
  if (destination===space || !(await permissions(db,actor,company,destination)).has("admin")) throw new Denied();
  const blockers:string[] = [];
  const pair = [company,[space,destination]];
  const grants = await db.query(`select person,role,count(*)::int as n from memberships where company=$1
    and space=any($2) group by person,role order by person,role`,pair);
  if (grants.rows.some(row=>row.n!==2)) blockers.push("Both spaces need identical members and roles.");
  if ((await db.query("select 1 from agent_permissions where company=$1 and space=any($2) limit 1",pair)).rowCount)
    blockers.push("A space has agent grants. This move cannot transfer agent access.");
  const policy = "select 1 from recovery_policy where company=$1 and space=$2";
  if ((await db.query(policy,[company,destination])).rowCount) blockers.push("Destination has a retention policy.");
  await tenant(db,company,space);
  if ((await db.query(policy,[company,space])).rowCount) blockers.push("Source has a retention policy.");
  const scope = [company,space];
  const project = await db.query(`select * from records where company=$1 and space=$2 and id=$3
    and kind='project' and recipient is null`,[...scope,id]);
  if (!project.rowCount) throw new Denied();
  const root = project.rows[0];
  const archive = (await db.query<Archive>(`select company,space,source,scope,upstream,archive_root as root,digest
    from import_sources where company=$1 and space=$2 and archive_root=$3 and not active`,[...scope,id])).rows[0];
  let rows;
  let links = 0;
  if (archive) {
    const snapshot = await inspectArchive(db,archive);
    rows = snapshot.entries;
    links = snapshot.links.length;
    if (!snapshot.intact || !rows.some(row=>row.id===id))
      blockers.push("The imported records or their links changed. An operator must reconcile the snapshot.");
    if (!await approved(db,archive) || !await approved(db,{...archive,space:destination}))
      blockers.push("Both spaces need a current source review for this snapshot and everyone with access.");
    await tenant(db,company,space);
  } else {
    const children = await db.query(`select * from records where company=$1 and space=$2 and parent=$3
      order by id limit 50`,[...scope,id]);
    rows = [root,...children.rows];
    if (root.parent || children.rows.length>=50 || children.rows.some(row=>row.kind!=="issue") ||
        rows.some(row=>!uuid.test(row.id) || !row.author.startsWith("human:") || row.recipient))
      blockers.push("Only human-created native projects with up to 49 direct issues or verified imports can move.");
  }
  const ids:string[] = rows.map(row=>row.id);
  const args = [...scope,ids];
  const flags = (await db.query(`select
    exists(select from records where company=$1 and space=$2 and parent=any($3) and parent<>$4) nested,
    exists(select from edges where company=$1 and space=$2 and (origin=any($3) or destination=any($3))) linked,
    exists(select from publications where company=$1 and space=$2 and record=any($3)) published,
    exists(select from binary_files where company=$1 and space=$2 and record=any($3)) attached`,[...args,id])).rows[0];
  if ((!archive && flags.nested) || flags.attached) blockers.push("Nested records or files must stay together.");
  if (!archive && flags.linked) blockers.push("Structured links prevent this move.");
  if (flags.published) blockers.push("A record has a public summary.");
  await tenant(db,company,destination);
  if ((await db.query(`select 1 from records where company=$1 and space=$2
    and (id=any($3) or (kind='project' and lower(trim(title))=lower(trim($4)))) limit 1`,
    [company,destination,ids,root.title])).rowCount) blockers.push("An ID or project name conflicts at the destination.");
  await tenant(db,company,space);
  const history = await db.query(`select id,space,revision from record_locations where company=$1 and space=$2
    and id=any($3) order by id`,args);
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(
    JSON.stringify([actor.id,company,space,destination,rows,archive,links,grants.rows,history.rows,blockers])));
  const checkpoint = Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,"0")).join("");
  const issues = rows.filter(row=>row.kind==="issue").length;
  const related = rows.filter(row=>row.kind==="comment" || row.kind==="history").length;
  if (op==="POST previewMove") return {checkpoint,issues,blockers,related,links,imported:Boolean(archive)};
  if (op!=="POST move" || input.approved!==true || input.checkpoint!==checkpoint || blockers.length) throw new Denied(409);
  await db.query(`select set_config('pm.move_actor',$1,true),set_config('pm.move_to',$2,true),
    set_config('pm.move_ids',$3,true),set_config('pm.move_root',$4,true)`,[actor.id,destination,ids.join(","),id]);
  const moved = await db.query("update records set space=$4 where company=$1 and space=$2 and id=any($3)",
    [...args,destination]);
  if (moved.rowCount!==ids.length) throw new Denied(409);
  await db.query(`insert into record_locations(company,space,id,previous)
    select $1,$4,x,array[$2::uuid] from unnest($3::text[]) x
    on conflict(company,id) do update set space=excluded.space,
      revision=record_locations.revision+1,
      previous=array_append(array_remove(record_locations.previous,record_locations.space),record_locations.space)`,[...args,destination]);
  if (archive) {
    const target = {...archive,space:destination};
    if (!await approved(db,archive) || !await approved(db,target) || !(await inspectArchive(db,target)).intact)
      throw new Denied(409);
  }
  await audit(db,actor,company,space,"project.move",JSON.stringify({id,destination,issues,...(archive ? {related,links} : {})}));
  return {id,destination,issues};
}

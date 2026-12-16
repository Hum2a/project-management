import type pg from "pg";
import type { Actor } from "./auth.ts";
import type { Input } from "./control.ts";
import { audit, Denied, field, identifier, permissions } from "./policy.ts";
import type { Env } from "../env.ts";
import { moveProject } from "./moves.ts";
import { source } from "./providers.ts";

export const operations: Record<string,string[]> = {
  "POST binary":["write","files"], "GET binary":["read","files"],
  "GET records":["read"], "GET detail":["read"], "GET search":["read"], "GET counts":["read"],
  "GET download":["read"], "GET export":["export"], "GET queue":["queue"], "POST proposals":["propose","queue"],
  "GET proposals":["admin"], "POST queue":["admin"], "POST publish":["admin"], "POST withdraw":["admin"],
  "POST records":["write"], "POST links":["write","read"], "POST source":["source"], "POST replay":["admin"],
  "GET receipts":["admin"], "POST pause":["admin"],
};

const shared = ["issue","comment","project","document","attachment","history","digest","board","archive"];
const directed = ["ping","notification","receipt"];
const visible = `company=$1 and space=$2 and
  ((kind=any($3) and recipient is null) or (kind=any($4) and (recipient=$5 or author=$5)))`;

export async function records(db: pg.PoolClient, pool: pg.Pool, env: Env, actor: Actor, company: string, space: string,
  op: string, input: Input, query: URLSearchParams) {
  if (["GET destinations","POST previewMove","POST move"].includes(op)) return moveProject(db,actor,company,space,op,input);
  const action = operations[op];
  if (!action) throw new Denied();
  const actions = await permissions(db,actor,company,space);
  if (!action.every(name=>actions.has(name))) throw new Denied(403);
  const scope = [company,space];
  const identity = (actor.key ? "agent:" : "human:")+actor.id;
  const args = [company,space,shared,directed,identity];
  const log = (target?: string) => audit(db,actor,company,space,op,target);
  async function detail(id: string, location = space) {
    // Linking or attaching a child must not grant a write-only key an existence check.
    if (!actions.has("read")) throw new Denied(403);
    const found = await db.query(`select id,title,body,kind,parent,author,created from records where ${visible} and id=$6`,[company,location,shared,directed,identity,id]);
    if (!found.rowCount) throw new Denied();
    return found.rows[0];
  }
  if (op === "POST binary" || op === "GET binary") {
    if (op === "POST binary") {
      const payload = field(input.payload,21848);
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || payload.length % 4) throw new Denied(400);
      const bytes = atob(payload);
      if (bytes.length > 16384) throw new Denied(413);
      if (btoa(bytes) !== payload) throw new Denied(400);
      const id = crypto.randomUUID();
      await db.query(`insert into records(company,space,id,kind,title,body,author)
        values($1,$2,$3,'attachment',$4,'Binary attachment',$5)`,[...scope,id,field(input.title),identity]);
      await db.query("insert into binary_files(company,space,record,payload) values($1,$2,$3,decode($4,'base64'))",
        [...scope,id,payload]);
      await log(id);
      return {id};
    }
    const attachment = await detail(field(query.get("id")));
    if (attachment.kind !== "attachment") throw new Denied();
    const blob = await db.query(`select replace(encode(payload,'base64'),chr(10),'') as payload,
      encode(checksum,'hex') as sha256 from binary_files where company=$1 and space=$2 and record=$3`,
      [...scope,attachment.id]);
    if (!blob.rowCount) throw new Denied();
    await log(attachment.id);
    return {id:attachment.id,...blob.rows[0]};
  }
  if (op === "GET counts") {
    return { groups:(await db.query(`select kind,count(*)::int as count from records where ${visible} group by kind`,args)).rows };
  }
  if (["GET records","GET search","GET export"].includes(op)) {
    if (op==="GET records" && query.has("kind") && (query.getAll("kind").length!==1 || query.get("kind")!=="project"))
      throw new Denied(400);
    const term = op === "GET search" ? field(query.get("q")) : "";
    if (op === "GET export") await log();
    const rows = await db.query(`select id,kind,title,body,created from records where ${visible}
      and strpos(lower(title||' '||body),lower($6))>0 and id>$7 and (not $8::boolean or kind='project') order by id limit 51`,
      [...args,term,query.get("after") ?? "",op==="GET records" && query.get("kind")==="project"]);
    return { records:rows.rows.slice(0,50),next:rows.rows.length>50 ? rows.rows[49].id : null };
  }
  if (op === "GET detail" || op === "GET download") {
    const id = field(query.get("id"));
    // Historical detail URLs are read-only. Never retarget writes or confer
    // access through a link. Re-enter the destination policy before reading.
    let location = space;
    if (op==="GET detail") {
      const current = await db.query("select space from record_locations where company=$1 and id=$2 and $3=any(previous)",
        [company,id,space]);
      location = current.rows[0]?.space ?? space;
      if (location!==space && !(await permissions(db,actor,company,location)).has("read")) throw new Denied();
    }
    const row = await detail(id,location);
    if (op === "GET download" && row.kind !== "attachment") throw new Denied();
    const edges = await db.query("select destination from edges where company=$1 and space=$2 and origin=$3",[company,location,id]);
    return { ...row, ...(location!==space ? {movedTo:location} : {}), links:edges.rows.map(edge=>edge.destination) };
  }
  if (op === "GET queue" || op === "GET proposals") {
    const kind = op === "GET queue" ? "queue" : "proposal";
    return { items:(await db.query(`select id,title,body,parent from records
      where company=$1 and space=$2 and kind=$3 order by created desc limit 50`,[...scope,kind])).rows };
  }
  if (op === "POST links") {
    const from = await detail(field(input.from));
    const to = await detail(field(input.to));
    if (!shared.includes(from.kind) || !shared.includes(to.kind)) throw new Denied();
    await db.query("insert into edges values($1,$2,$3,$4) on conflict do nothing",[...scope,from.id,to.id]);
    await log(from.id);
    return { ok:true };
  }
  if (op === "POST publish" || op === "POST withdraw") {
    const record = await detail(field(input.id));
    if (!shared.includes(record.kind)) throw new Denied();
    if (op === "POST withdraw") {
      await db.query(`with removed as (delete from publications where company=$1 and space=$2 and record=$3 returning slug)
        delete from public_summaries where slug in (select slug from removed)`,[...scope,record.id]);
      await log(record.id);
      return { ok:true };
    }
    if (input.approved !== true) throw new Denied(400);
    const published = await db.query(`with approved as (
      insert into publications(company,space,record,summary) values($1,$2,$3,$4) returning slug,summary)
      insert into public_summaries select slug,summary from approved returning slug`,[...scope,record.id,field(input.summary,200)]);
    await log(record.id);
    return published.rows[0];
  }
  if (op === "GET receipts") {
    return { items:(await db.query("select connection,fingerprint,received,processed from incoming where company=$1 and space=$2 order by received desc limit 50",scope)).rows };
  }
  if (op === "POST pause") {
    const id = identifier(input.connection);
    if (!(await db.query("update connections set active=false where company=$1 and space=$2 and id=$3",[...scope,id])).rowCount) throw new Denied();
    await log(id);
    return { ok:true };
  }
  if (op === "POST source" || op === "POST replay") {
    const id = identifier(input.connection);
    let external;
    if (op === "POST replay") {
      const receipt = await db.query(`update incoming set processed=now() where company=$1 and space=$2 and connection=$3
        and fingerprint=$4 returning external_id`,[...scope,id,field(input.fingerprint)]);
      if (!receipt.rowCount) throw new Denied();
      external = receipt.rows[0].external_id;
    } else external = field(input.external);
    const response = await source(db,pool,env,company,space,id,external);
    if (!response.ok) throw new Denied(response.status);
    await log(id);
    return response.json();
  }
  if (!["POST records","POST queue","POST proposals"].includes(op)) throw new Denied();
  const kind = op === "POST proposals" ? "proposal" : op === "POST queue" ? "queue" : field(input.kind ?? "issue");
  if (op === "POST records" && !shared.includes(kind) && !directed.includes(kind)) throw new Denied(400);
  if (kind === "queue" && input.approved !== true) throw new Denied(400);
  let recipient = null;
  if (directed.includes(kind)) {
    recipient = field(input.recipient);
    const allowed = await db.query(`select 1 from memberships where company=$1 and space=$2 and 'human:'||person=$3
      union all select 1 from agent_permissions p join agents a on (a.company,a.id)=(p.company,p.agent)
      where p.company=$1 and p.space=$2 and 'agent:'||p.agent=$3 and a.active and p.action='read'`,[...scope,recipient]);
    if (!allowed.rowCount) throw new Denied();
  }
  const parent = input.parent ? field(input.parent) : null;
  if (kind === "proposal") {
    if (!(await db.query("select 1 from records where company=$1 and space=$2 and id=$3 and kind='queue'",[...scope,parent])).rowCount) throw new Denied();
  } else if (parent && (!shared.includes(kind) || !shared.includes((await detail(parent)).kind))) throw new Denied();
  const id = crypto.randomUUID();
  await db.query(`insert into records(company,space,id,kind,title,body,parent,recipient,author)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[...scope,id,kind,field(input.title),field(input.body,12000),parent,recipient,identity]);
  await log(id);
  return { id };
}

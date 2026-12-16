import type pg from "pg";
import { field, identifier, requireOpen, tenant, requireRole } from "./policy.ts";

export interface Candidate {
  company?: string;
  space?: string;
  source?: string;
  upstream?: string;
  kind?: string;
  created?: string;
  parent?: string;
  id: string;
  title: string;
  body: string;
  disposition?: "exclude" | "approved";
}

const kinds = ["issue","project","document","comment","history","archive","digest"];
const external = /^[A-Za-z0-9_.:-]{1,80}$/;

// Operator maps immutable source identity separately from the classified input.
// Only synthetic, parent-first batches. Dry runs exercise the same SQL and roll back.
export async function backfill(db: pg.Client, company: string, space: string, source: string,
  batch: Candidate[], apply = false) {
  identifier(company);
  identifier(space);
  if (!/^[a-z0-9_-]{1,32}$/.test(source) || !Array.isArray(batch) || batch.length > 100) throw Error("invalid batch");
  const report = { total:batch.length,excluded:0,unclassified:0,conflicting:0,eligible:0,matched:0,inserted:0 };
  await requireRole(db,"pm_import");
  await db.query("begin isolation level serializable");
  try {
    await tenant(db,company,space);
    await requireOpen(db,company,space);
    const mapping = await db.query(`select upstream from import_sources where company=$1 and space=$2
      and source=$3 and active and current_database()='pm_rehearsal' and inet_server_addr()='127.0.0.1'`,
      [company,space,source]);
    if (!mapping.rowCount) throw Error("inactive local mapping");
    const upstream = mapping.rows[0].upstream;
    for (const row of batch) {
      if (row?.disposition === "exclude") { report.excluded++; continue; }
      if (row?.disposition !== "approved" || !row.company || !row.space || !row.source || !row.upstream ||
          !row.created || !row.kind || !kinds.includes(row.kind)) {
        report.unclassified++;
        continue;
      }
      if (row.company !== company || row.space !== space || row.source !== source || row.upstream !== upstream ||
          typeof row.id !== "string" || !external.test(row.id) || batch.filter(o=>o?.id===row.id).length!==1 ||
          !Number.isFinite(Date.parse(row.created)) || new Date(row.created).toISOString()!==row.created ||
          (["history","comment"].includes(row.kind) && !row.parent)) {
        report.conflicting++;
        continue;
      }
      let parent = null;
      if (row.parent !== undefined) {
        const previous = await db.query(`select record from provenance where company=$1 and space=$2
          and source=$3 and upstream=$4 and external_id=$5`,[company,space,source,upstream,field(row.parent)]);
        if (!previous.rowCount) { report.conflicting++; continue; }
        parent = previous.rows[0].record;
      }
      const id = "import:"+source+":"+row.id;
      const values = [company,space,id,field(row.title),field(row.body,12000),row.kind,parent,row.created];
      const inserted = await db.query(`insert into records(company,space,id,title,body,kind,parent,created,author)
        values($1,$2,$3,$4,$5,$6,$7,$8,'import') on conflict do nothing`,values);
      const ref = [company,space,source,upstream,row.id,id];
      const hash = "sha256(convert_to(jsonb_build_array(title,body,kind,parent,extract(epoch from created))::text,'UTF8'))";
      if (inserted.rowCount) {
        await db.query(`insert into provenance(company,space,source,upstream,external_id,record,checksum)
          select $1,$2,$3,$4,$5,$6,${hash} from records where company=$1 and space=$2 and id=$6`,ref);
      }
      const verified = await db.query(`select 1 from records r join provenance p using(company,space)
        where r.company=$1 and r.space=$2 and p.source=$3 and p.upstream=$4 and p.external_id=$5
        and p.record=$6 and r.id=p.record and p.checksum=${hash} and r.title=$7 and r.body=$8 and r.kind=$9
        and r.parent is not distinct from $10 and r.created=$11`,[...ref,...values.slice(3)]);
      if (!verified.rowCount) { report.conflicting++; continue; }
      report.eligible++;
      if (apply && inserted.rowCount) report.inserted++;
      if (apply || !inserted.rowCount) report.matched++;
    }
    if (apply && report.conflicting) throw Error("mapping conflict; batch rolled back");
    await db.query(apply ? "commit" : "rollback");
    return report;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

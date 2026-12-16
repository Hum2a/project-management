import type pg from "pg";
import { field, identifier, tenant } from "./policy.ts";

export interface Candidate {
  company?: string;
  space?: string;
  source?: string;
  id: string;
  title: string;
  body: string;
  disposition?: "exclude" | "approved";
}

// Operator-supplied, classified input only. Never infer ownership from an ID.
export async function backfill(db: pg.Client, company: string, space: string, source: string,
  batch: Candidate[], apply = false) {
  identifier(company);
  identifier(space);
  if (!/^[a-z0-9_-]{1,32}$/.test(source) || batch.length > 100) throw Error("invalid batch");
  const report = { total:batch.length,excluded:0,unclassified:0,conflicting:0,eligible:0,matched:0,inserted:0 };
  const role = (await db.query("select current_user as name,rolsuper,rolbypassrls from pg_roles where rolname=current_user")).rows[0];
  if (role.name !== "pm_import" || role.rolsuper || role.rolbypassrls) throw Error("invalid import role");
  await db.query("begin");
  try {
    await tenant(db,company,space);
    for (const row of batch) {
      if (row.disposition === "exclude") { report.excluded++; continue; }
      if (row.disposition !== "approved" || !row.company || !row.space || !row.source) {
        report.unclassified++;
        continue;
      }
      if (row.company !== company || row.space !== space || row.source !== source ||
          batch.some(other => other !== row && other.id === row.id)) {
        report.conflicting++;
        continue;
      }
      const id = "import-"+source+"-"+field(row.id,48);
      const params = [company,space,id,field(row.title),field(row.body,12000)];
      report.eligible++;
      if (apply) {
        const result = await db.query(`insert into records(company,space,id,title,body,kind,author)
          values($1,$2,$3,$4,$5,'issue','import') on conflict do nothing`,params);
        report.inserted += result.rowCount ?? 0;
      }
      const result = await db.query(`select (sha256(convert_to(jsonb_build_array(title,body)::text,'UTF8')) =
        sha256(convert_to(jsonb_build_array($4::text,$5::text)::text,'UTF8'))
        and kind='issue' and author='import') as identical
        from records where company=$1 and space=$2 and id=$3`,params);
      if (result.rows[0]?.identical) report.matched++;
      else if (result.rowCount || apply) report.conflicting++;
    }
    if (apply && report.conflicting) throw Error("mapping conflict; batch rolled back");
    await db.query(apply ? "commit" : "rollback");
    return report;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

// Deliberately no fallback to DATABASE_URL or a Worker/provider binding.
import pg from "pg";
import { readFile } from "node:fs/promises";
import { manifest, stage } from "../apps/worker/src/private/stage-projects.ts";

async function load(file) {
  const raw = await readFile(file);
  if (raw.length>32_000_000) throw Error();
  return JSON.parse(raw.toString("utf8"));
}

async function run(target,mode,file,checkpoint,...extra) {
  if (target==="offline" && mode==="index" && checkpoint===undefined) {
    const data = await load(file);
    const plans = await manifest(data);
    return plans.map(p=>({
      index:data.findIndex(row=>row.provider+":"+row.authority+"/"+row.project===p.archive.upstream),
      digest:p.archive.digest,records:p.entries.length,links:p.edges.length,withheld:p.withheld,duplicates:p.duplicates,
    })).sort((a,b)=>a.index-b.index);
  }
  if (extra.length || (mode==="plan" ? checkpoint!==undefined : mode!=="apply" || !/^[a-f0-9]{64}$/.test(checkpoint))) throw Error();
  const local = target==="local";
  const url = local ? process.env.PM_TEST_IMPORT : process.env.PM_STAGE_IMPORT;
  if (!url || process.env.PM_ENV==="production" || process.env.NODE_ENV==="production") throw Error();
  if (local) {
    if (!/^postgresql:\/\/pm_import:[a-zA-Z0-9_-]+@127\.0\.0\.1:\d+\/pm_rehearsal$/.test(url)) throw Error();
  } else {
    const match = /^postgresql:\/\/pm_import:[a-zA-Z0-9._%~-]+@([a-z0-9.-]+):5432\/pm_private_staging\?sslmode=verify-full$/.exec(url);
    if (target!=="staging" || !match || match[1]!==process.env.PM_STAGE_HOST) throw Error();
  }
  const data = await load(file);
  const db = new pg.Client({connectionString:url,connectionTimeoutMillis:5000});
  try {
    await db.connect();
    const database = local ? "pm_rehearsal" : "pm_private_staging";
    if (!(await db.query("select 1 where current_database()=$1",[database])).rowCount) throw Error();
    return await stage(db,data,checkpoint);
  } finally { await db.end(); }
}

try {
  console.log(JSON.stringify(await run(...process.argv.slice(2))));
} catch {
  console.error("Staging stopped. Verify the destination, role, reviews, source identities, checkpoint and reconciliation privately.");
  process.exitCode = 1;
}

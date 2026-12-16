// Separate privileges. The project path can only run the existing rollback mode.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { bootstrap, classify } from "../apps/worker/src/private/local-onboarding.ts";
import { backfill } from "../apps/worker/src/private/backfill.ts";

async function run(mode,file,expected,...extra) {
  const move = mode==="dry-run";
  if ((!move && mode!=="seed-plan" && mode!=="seed-local") || extra.length) throw Error();
  const url = move ? process.env.PM_TEST_IMPORT : process.env.PM_TEST_OPERATOR;
  const role = move ? "pm_import" : "postgres";
  if (!url || !new RegExp("^postgresql://"+role+":[A-Za-z0-9_-]+@127\\.0\\.0\\.1:[0-9]+/pm_rehearsal$").test(url)) throw Error();
  const raw = await readFile(file);
  if (raw.length > 4_000_000) throw Error();
  const input = JSON.parse(raw.toString("utf8"));
  const hash = createHash("sha256").update(move ? "project-v1\0" : "seed-v1\0").update(raw);
  const db = new pg.Client({connectionString:url,connectionTimeoutMillis:3000});
  try {
    await db.connect();
    if (!move) {
      const checkpoint = hash.digest("hex");
      if (mode==="seed-local" ? expected!==checkpoint : expected!==undefined) throw Error();
      return {...await bootstrap(db,input,checkpoint,mode==="seed-local"),checkpoint};
    }
    const {company,space,source,batch,report,links} = classify(input);
    const result = await backfill(db,company,space,source,batch,false);
    if (result.eligible!==batch.length || result.conflicting) throw Error();
    const counts = {...report,links:links.size,eligible:result.eligible,matched:result.matched,rolledBack:true};
    const checkpoint = hash.update(JSON.stringify(counts)).digest("hex");
    if (expected!==undefined && expected!==checkpoint) throw Error();
    return {...counts,checkpoint};
  } finally {
    await db.end();
  }
}

try {
  console.log(JSON.stringify(await run(...process.argv.slice(2))));
} catch {
  console.error("Onboarding stopped. Check local role, identities, classifications, mappings and checkpoint.");
  process.exitCode = 1;
}

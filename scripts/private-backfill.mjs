import pg from "pg";
import { readFile } from "node:fs/promises";
import { backfill } from "../apps/worker/src/private/backfill.ts";

const url = process.env.PM_TEST_IMPORT;
if (!url || !["localhost","127.0.0.1"].includes(new URL(url).hostname)) throw Error("Local importer required");
const [file,company,space,source,mode] = process.argv.slice(2);
const client = new pg.Client(url);
try {
  const batch = JSON.parse(await readFile(file,"utf8"));
  await client.connect();
  console.log(JSON.stringify(await backfill(client,company,space,source,batch,mode === "--apply-local")));
} catch {
  console.error("Private rehearsal failed. Inspect role, batch and mapping locally.");
  process.exitCode = 1;
} finally {
  await client.end();
}

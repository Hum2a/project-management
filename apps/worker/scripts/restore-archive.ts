/**
 * Restore a JSONL archive onto a Neon branch. Refuses production.
 *
 *   RESTORE_TARGET=neon-branch \
 *   PRODUCTION_DATABASE_HOST=ep-production.region.aws.neon.tech \
 *   DATABASE_URL=postgres://...@ep-branch.region.aws.neon.tech/neondb \
 *   node --experimental-strip-types apps/worker/scripts/restore-archive.ts archive.jsonl
 */
import { readFile } from "node:fs/promises";
import pg from "pg";
import { parseArchiveLine, restoreAllowed } from "../../../packages/core/src/archive.ts";

const file = process.argv[2];
const decision = restoreAllowed(process.env.DATABASE_URL, process.env.RESTORE_TARGET, process.env.PRODUCTION_DATABASE_HOST);
if (!decision.ok) {
  console.error(decision.reason);
  process.exit(1);
}
if (!file) {
  console.error("Pass the JSONL file to restore.");
  process.exit(1);
}

const column = /^[a-z_][a-z0-9_]*$/;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const text = await readFile(file, "utf8");
  let count = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const record = parseArchiveLine(line);
    if (!record) continue;
    const columns = Object.keys(record.row);
    if (columns.length === 0 || columns.some((name) => !column.test(name))) {
      throw new Error(`invalid columns for ${record.table}`);
    }
    const values = columns.map((name) => record.row[name]);
    const placeholders = values.map((_, index) => `$${index + 1}`).join(", ");
    await client.query(
      `INSERT INTO ${record.table} (${columns.join(", ")}) VALUES (${placeholders})`,
      values,
    );
    count += 1;
  }
  await client.query("COMMIT");
  console.log(`restored ${count} rows`);
} catch (error) {
  await client.query("ROLLBACK");
  console.error(error instanceof Error ? error.message : "restore failed");
  process.exitCode = 1;
} finally {
  await client.end();
}

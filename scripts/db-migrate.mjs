import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const sql = neon(databaseUrl);
await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

const directory = path.join(root, "apps/worker/migrations");
const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
for (const file of files) {
  const applied = await sql`SELECT id FROM schema_migrations WHERE id = ${file}`;
  if (applied.length > 0) {
    console.log(`skip ${file}`);
    continue;
  }
  const source = await readFile(path.join(directory, file), "utf8");
  const statements = source
    .split(/;\s*(?:\r?\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.split("\n").some((line) => line.trim() && !line.trim().startsWith("--")));
  await sql.transaction(statements.map((statement) => sql.query(statement)));
  await sql`INSERT INTO schema_migrations (id) VALUES (${file})`;
  console.log(`applied ${file}`);
}

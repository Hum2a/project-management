import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const local = /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
const pool = local ? new pg.Pool({ connectionString: databaseUrl }) : null;
const sql = local
  ? async (strings, ...values) => {
      const text = strings.reduce((query, part, index) => query + part + (index < values.length ? `$${index + 1}` : ""), "");
      const result = await pool.query(text, values);
      return result.rows;
    }
  : neon(databaseUrl);
if (local) {
  sql.query = (text, params) => {
    let pending = null;
    const start = () => {
      pending ??= pool.query(text, params).then((result) => result.rows);
      return pending;
    };
    return { then: (ok, err) => start().then(ok, err) };
  };
  sql.transaction = async (queries) => {
    const results = [];
    for (const query of queries) results.push(await query);
    return results;
  };
}
function splitSql(source) {
  const statements = [];
  let current = "";
  let dollar = null;
  const keep = (statement) => statement.split("\n").some((line) => line.trim() && !line.trim().startsWith("--"));
  for (let index = 0; index < source.length; index += 1) {
    if (!dollar && source.startsWith("--", index)) {
      const end = source.indexOf("\n", index);
      current += end === -1 ? source.slice(index) : source.slice(index, end + 1);
      index = end === -1 ? source.length : end;
      continue;
    }
    const tag = source.slice(index).match(/^\$[A-Za-z0-9_]*\$/);
    if (tag) {
      dollar = dollar === tag[0] ? null : dollar ?? tag[0];
      current += tag[0];
      index += tag[0].length - 1;
      continue;
    }
    if (source[index] === ";" && !dollar) {
      const statement = current.trim();
      if (statement && keep(statement)) statements.push(statement);
      current = "";
      continue;
    }
    current += source[index];
  }
  const tail = current.trim();
  if (tail && keep(tail)) statements.push(tail);
  return statements;
}

await sql`CREATE TABLE IF NOT EXISTS public.schema_migrations (
  id text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

const directory = path.join(root, "apps/worker/migrations");
const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();

// Atomic + concurrency-safe (PRJ-749): each migration and its
// schema_migrations marker commit in ONE transaction, guarded by a
// transaction-scoped advisory lock, so two runners cannot interleave
// and a crash never leaves a half-applied migration marked done.
// Local Postgres uses a single client with a real BEGIN/COMMIT (the old
// path ran statements one by one, so CI did not test production shape).
const LOCK_KEY = 727_001;
for (const file of files) {
  const applied = await sql`SELECT id FROM public.schema_migrations WHERE id = ${file}`;
  if (applied.length > 0) {
    console.log(`skip ${file}`);
    continue;
  }
  const source = await readFile(path.join(directory, file), "utf8");
  const statements = splitSql(source);
  if (local) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL search_path TO public");
      await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
      const again = await client.query("SELECT id FROM public.schema_migrations WHERE id = $1", [file]);
      if (again.rows.length === 0) {
        for (const statement of statements) await client.query(statement);
        await client.query("INSERT INTO public.schema_migrations (id) VALUES ($1)", [file]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } else {
    await sql.transaction([
      sql.query("SET LOCAL search_path TO public"),
      sql.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]),
      ...statements.map((statement) => sql.query(statement)),
      sql.query("INSERT INTO public.schema_migrations (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [file]),
    ]);
  }
  console.log(`applied ${file}`);
}
if (pool) await pool.end();

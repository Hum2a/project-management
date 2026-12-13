import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: databaseUrl });
const count = Number(process.env.LOAD_ROWS ?? 5000);
await pool.query("INSERT INTO issues (id, identifier, title, state_type, agent_key, created_at, updated_at, completed_at) SELECT 'load:' || g, 'LD-' || g, 'load', 'completed', 'grok', now() - (g || ' minutes')::interval, now(), now() FROM generate_series(1, $1) g ON CONFLICT (id) DO NOTHING", [count]);
const queries = [
  "SELECT count(*) FROM issues WHERE deleted_at IS NULL",
  "SELECT agent_key, count(*) FROM issues WHERE deleted_at IS NULL GROUP BY 1",
  "SELECT id FROM issues WHERE identifier ILIKE 'LD-%' ORDER BY updated_at DESC LIMIT 40",
  "SELECT issue_id FROM issue_events WHERE event_type = 'state_changed' ORDER BY occurred_at DESC LIMIT 20",
];
for (const query of queries) {
  const started = performance.now();
  const explained = await pool.query(`EXPLAIN (ANALYZE, FORMAT TEXT) ${query}`);
  const elapsed = performance.now() - started;
  console.log(`\n# ${elapsed.toFixed(1)} ms wall\n${query}`);
  console.log(explained.rows.map((row) => row["QUERY PLAN"]).join("\n"));
}
await pool.query("DELETE FROM issues WHERE id LIKE 'load:%'");
await pool.end();

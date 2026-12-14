import { neon } from "@neondatabase/serverless";
import pg from "pg";
import { buildSampleChangeSet } from "../packages/core/src/sample.ts";
import { statementsFor } from "../packages/core/src/sql.ts";

if (process.env.NODE_ENV === "production" || process.env.PM_ENV === "production") {
  console.error("Refusing to load sample data when NODE_ENV or PM_ENV is production.");
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const local = /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
const pool = local ? new pg.Pool({ connectionString: databaseUrl }) : null;
const sql = local
  ? Object.assign(
      async (strings, ...values) => {
        const text = strings.reduce((query, part, index) => query + part + (index < values.length ? `$${index + 1}` : ""), "");
        const result = await pool.query(text, values);
        return result.rows;
      },
      {
        query: (text, params) => {
          let pending = null;
          const start = () => {
            pending ??= pool.query(text, params).then((result) => result.rows);
            return pending;
          };
          return { then: (ok, err) => start().then(ok, err) };
        },
        transaction: async (queries) => {
          const results = [];
          for (const query of queries) results.push(await query);
          return results;
        },
      },
    )
  : neon(databaseUrl);
const cleanup = [
  "DELETE FROM issue_events WHERE issue_id LIKE 'sample:%' OR external_id LIKE 'sample:%'",
  "DELETE FROM comments WHERE id LIKE 'sample:%'",
  "DELETE FROM attachments WHERE id LIKE 'sample:%'",
  "DELETE FROM issue_relations WHERE id LIKE 'sample:%'",
  "DELETE FROM issues WHERE id LIKE 'sample:%'",
  "DELETE FROM milestones WHERE id LIKE 'sample:%'",
  "DELETE FROM project_updates WHERE id LIKE 'sample:%'",
  "DELETE FROM documents WHERE id LIKE 'sample:%'",
  "DELETE FROM projects WHERE id LIKE 'sample:%'",
  "DELETE FROM labels WHERE id LIKE 'sample:%'",
  "DELETE FROM cycles WHERE id LIKE 'sample:%'",
  "DELETE FROM users WHERE id LIKE 'sample:%'",
  "DELETE FROM teams WHERE id LIKE 'sample:%'",
  "DELETE FROM webhook_receipts WHERE id LIKE 'sample:%'",
  "DELETE FROM agent_board_reads WHERE post_id LIKE 'sample:board:%'",
  "DELETE FROM agent_board_posts WHERE id LIKE 'sample:board:%'",
];
await sql.transaction(cleanup.map((statement) => sql.query(statement)));
const statements = statementsFor(buildSampleChangeSet());
await sql.transaction(statements.map((statement) => sql.query(statement.text, statement.params)));
await sql.query(`INSERT INTO agent_board_posts (id, author, kind, title, body, links, audience_all, audience, created_at) VALUES
  ('sample:board:grok', 'grok', 'update', 'Grok shipped the morning note', 'The sync cursor is caught up.', '["LAB-1"]'::jsonb, true, '[]'::jsonb, '2026-12-14T08:00:00Z'),
  ('sample:board:dot', 'dot', 'needs-help', 'Dot needs a review', 'Please look at the blocked chain.', '["LAB-4"]'::jsonb, false, '["grok"]'::jsonb, '2026-12-14T09:00:00Z'),
  ('sample:board:muse', 'muse', 'done', 'Muse finished the digest', 'The weekly note is stored.', '[]'::jsonb, true, '[]'::jsonb, '2026-12-14T07:00:00Z')`);
await sql.query(`INSERT INTO agent_board_reads (post_id, agent, read_at) VALUES
  ('sample:board:muse', 'grok', '2026-12-14T09:30:00Z')`);
console.log("Loaded synthetic sample data. These rows are not a Linear export.");

import { createHash } from "node:crypto";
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
  "DELETE FROM issue_relations WHERE issue_id IN (SELECT issue_id FROM native_tickets WHERE creator_agent = 'sample') OR related_issue_id IN (SELECT issue_id FROM native_tickets WHERE creator_agent = 'sample')",
  "DELETE FROM comments WHERE issue_id IN (SELECT issue_id FROM native_tickets WHERE creator_agent = 'sample')",
  "DELETE FROM issue_events WHERE issue_id IN (SELECT issue_id FROM native_tickets WHERE creator_agent = 'sample')",
  "DELETE FROM native_tickets WHERE creator_agent = 'sample'",
  "DELETE FROM issues WHERE raw->>'sample' = 'true'",
  "DELETE FROM agent_board_tokens WHERE id = 'sample:board-token:muse'",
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
  "DELETE FROM agent_pings WHERE id LIKE 'sample:ping:%'",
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
await sql.query(`INSERT INTO agent_pings
  (id, sender, recipient, kind, priority, message, ticket, chain_id, depth, dedupe_key, created_at, expires_at, record, channel)
  VALUES ('sample:ping:1', 'grok', 'muse', 'heads-up', 'normal', 'Seeded ping: sync cursor is caught up.', 'LAB-1',
    'sample:ping:chain', 0, 'sample:ping:1', '2026-12-14T09:00:00Z', now() + interval '7 days', 'ping', 'ping')`);
await sql.query(`INSERT INTO agent_pings
  (id, sender, recipient, kind, priority, message, ticket, chain_id, depth, dedupe_key, created_at, expires_at, read_at, receipt_confirmed_at, receipt_board_post_id, record, channel)
  VALUES ('sample:ping:2', 'grok', 'muse', 'done', 'normal', 'Seeded read ping: receipt already confirmed.', 'LAB-2',
    'sample:ping:chain:2', 0, 'sample:ping:2', '2026-12-14T08:00:00Z', now() + interval '7 days',
    '2026-12-14T08:30:00Z', '2026-12-14T08:30:01Z', 'sample:board:muse', 'ping', 'ping')`);
await sql.query(`INSERT INTO agent_pings
  (id, sender, recipient, kind, priority, message, ticket, chain_id, depth, dedupe_key, created_at, expires_at, record, channel)
  VALUES ('sample:ping:log:1', 'muse', 'grok', 'log', 'normal', $1, NULL, 'sample:dialog:chain', 0, 'sample:dialog:1',
    '2026-12-14T10:00:00Z', NULL, 'log', 'grok-bot-direct')`,
["Seeded dialog: plain text\n  **not bold**\n<script>not html</script>"]);
// Sample native PRJ ticket, blocked by LAB-2, plus a local-only board token
// for muse (documented in docs/tickets.md; this seed refuses production).
// Ticket numbers come from the owner account's counter (migration 1000).
const allocated = await sql.query(
  `INSERT INTO account_counters (name, value) VALUES ('ticket', 1)
   ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + 1
   RETURNING value::int AS number`,
);
const nativeNumber = allocated[0].number;
const nativeKey = `PRJ-${nativeNumber}`;
const nativeId = `projects:${nativeKey}`;
await sql.query(
  `INSERT INTO issues (
     id, identifier, display_id, title, description, state_name, state_type, priority,
     project_id, agent_key, url, created_at, updated_at, blocked, labels, raw,
     source_id, source_kind, external_id, kind, counts_in_stats, synced_at
   ) VALUES (
     $1, $2, $2, 'Sample native ticket', 'Seeded PRJ ticket blocked by LAB-2.', 'Todo', 'unstarted', 2,
     'sample:project:lab', 'dot', $3, '2026-12-14T08:30:00Z', '2026-12-14T08:30:00Z', true,
     '[{"id":"projects:label:agent:dot","name":"agent:dot"},{"id":"projects:label:blocked","name":"blocked"}]'::jsonb,
     '{"native":true,"sample":true,"creatorAgent":"sample","blockedLabel":false}'::jsonb,
     'projects', 'projects', $2, 'issue', true, now()
   )`,
  [nativeId, nativeKey, `https://projects.humza.website/issues/${nativeKey}`],
);
await sql.query(
  `INSERT INTO native_tickets (issue_id, number, creator_agent, status, origin, created_at, updated_at)
   VALUES ($1, $2, 'sample', 'todo', 'api', '2026-12-14T08:30:00Z', '2026-12-14T08:30:00Z')`,
  [nativeId, nativeNumber],
);
await sql.query(
  `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
   VALUES ($1, $2, 'sample:issue:2', 'blocks', 'incoming', '{"native":true,"sample":true}'::jsonb)`,
  [`projects:blocks:sample:issue:2->${nativeId}`, nativeId],
);
await sql.query(
  "INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES ('sample:board-token:muse', 'muse', $1)",
  [createHash("sha256").update("local-dev-board-token").digest("hex")],
);
console.log(`Loaded synthetic sample data including native ticket ${nativeKey}. These rows are not a Linear export.`);

import { neon } from "@neondatabase/serverless";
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

const sql = neon(databaseUrl);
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
];
await sql.transaction(cleanup.map((statement) => sql.query(statement)));
const statements = statementsFor(buildSampleChangeSet());
await sql.transaction(statements.map((statement) => sql.query(statement.text, statement.params)));
console.log("Loaded synthetic sample data. These rows are not a Linear export.");

import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import pg from "pg";
import { boardAgentKey, hashBoardToken } from "../packages/core/src/board.ts";

const databaseUrl = process.env.DATABASE_URL;
const [command, target] = process.argv.slice(2);

if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

if (!command || !["mint", "revoke", "revoke-id", "list"].includes(command)) {
  console.error(`Usage:
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs mint <agent>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs revoke <agent>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs revoke-id <id>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs list`);
  process.exit(1);
}

if (command === "mint" && process.env.CI) {
  console.error("Refusing to mint a token when CI is set.");
  process.exit(1);
}

const local = /^postgres(ql)?:\/\//i.test(databaseUrl) && !databaseUrl.includes("neon.tech");
const pool = local ? new pg.Pool({ connectionString: databaseUrl, max: 1 }) : null;
const sql = local
  ? async (strings, ...values) => {
      const text = strings.reduce((query, part, index) => query + part + (index < values.length ? `$${index + 1}` : ""), "");
      const result = await pool.query(text, values);
      return result.rows;
    }
  : neon(databaseUrl);

function fail(error) {
  const message = error instanceof Error ? error.message : String(error);
  const redacted = message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  console.error(redacted.includes("password authentication") ? "database error" : redacted);
  process.exitCode = 1;
}

try {
  if (command === "list") {
    const rows = await sql`SELECT id, agent, created_at, revoked_at, left(token_hash, 8) AS hash_prefix
      FROM agent_board_tokens
      ORDER BY created_at DESC`;
    for (const row of rows) {
      const revoked = row.revoked_at ? "revoked" : "active";
      process.stdout.write(`${row.id}\t${row.agent}\t${revoked}\t${row.hash_prefix}\n`);
    }
  } else if (command === "mint") {
    const agent = boardAgentKey(target ?? "");
    if (!agent) {
      console.error("unknown agent");
      process.exitCode = 1;
    } else {
      const token = randomBytes(32).toString("base64url");
      const id = `tok_${randomBytes(8).toString("hex")}`;
      const tokenHash = await hashBoardToken(token);
      await sql`INSERT INTO agent_board_tokens (id, agent, token_hash) VALUES (${id}, ${agent}, ${tokenHash})`;
      process.stderr.write("Shown once. Store it in that agent's secret store. It is not saved and will not be shown again.\n");
      process.stdout.write(`agent: ${agent}\nid: ${id}\ntoken: ${token}\n`);
    }
  } else if (command === "revoke") {
    const agent = boardAgentKey(target ?? "");
    if (!agent) {
      console.error("unknown agent");
      process.exitCode = 1;
    } else {
      const rows = await sql`UPDATE agent_board_tokens SET revoked_at = now()
        WHERE agent = ${agent} AND revoked_at IS NULL
        RETURNING id`;
      process.stdout.write(`revoked ${rows.length} token(s) for ${agent}\n`);
    }
  } else {
    const id = (target ?? "").trim();
    if (!/^tok_[a-f0-9]{16}$/.test(id)) {
      console.error("invalid token id");
      process.exitCode = 1;
    } else {
      const rows = await sql`UPDATE agent_board_tokens SET revoked_at = now()
        WHERE id = ${id} AND revoked_at IS NULL
        RETURNING id, agent`;
      if (rows.length === 0) process.stdout.write(`no active token ${id}\n`);
      else process.stdout.write(`revoked ${rows[0].id} for ${rows[0].agent}\n`);
    }
  }
} catch (error) {
  fail(error);
} finally {
  if (pool) await pool.end();
}

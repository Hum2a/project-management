import { readdir, readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import pg from "pg";
import { boardAgentKey, hashBoardToken } from "../packages/core/src/board.ts";
import { encryptBoardToken, tokenEncryptionConfigured } from "../apps/worker/src/token-crypto.ts";

const databaseUrl = process.env.DATABASE_URL;
const encryptionKey = process.env.TOKEN_ENCRYPTION_KEY;
const [command, target, extra] = process.argv.slice(2);

if (!databaseUrl) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

if (!command || !["mint", "revoke", "revoke-id", "list", "backfill"].includes(command)) {
  console.error(`Usage:
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs mint <agent>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs revoke <agent>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs revoke-id <id>
  DATABASE_URL=postgres://… node scripts/agent-board-token.mjs list
  DATABASE_URL=postgres://… TOKEN_ENCRYPTION_KEY=… node scripts/agent-board-token.mjs backfill --dir /secure/token-files

backfill reads plaintext tokens from files in --dir (never from argv), matches
them to existing SHA-256 hashes, and stores AES-GCM ciphertext. It never prints
token values. TOKEN_ENCRYPTION_KEY must match the Worker secret.`);
  process.exit(1);
}

if ((command === "mint" || command === "backfill") && process.env.CI) {
  console.error("Refusing to mint or backfill a token when CI is set.");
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

async function seal(token) {
  if (!tokenEncryptionConfigured(encryptionKey)) return null;
  return encryptBoardToken(encryptionKey, token);
}

try {
  if (command === "list") {
    const rows = await sql`SELECT id, agent, created_at, revoked_at, left(token_hash, 8) AS hash_prefix,
        (token_ciphertext IS NOT NULL AND token_iv IS NOT NULL) AS copyable
      FROM agent_board_tokens
      ORDER BY created_at DESC`;
    for (const row of rows) {
      const revoked = row.revoked_at ? "revoked" : "active";
      const copyable = row.copyable ? "copyable" : "hash-only";
      process.stdout.write(`${row.id}\t${row.agent}\t${revoked}\t${copyable}\t${row.hash_prefix}\n`);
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
      const sealed = await seal(token);
      await sql`INSERT INTO agent_board_tokens (id, agent, token_hash, token_ciphertext, token_iv, token_enc_version)
        VALUES (${id}, ${agent}, ${tokenHash}, ${sealed?.ciphertext ?? null}, ${sealed?.iv ?? null}, ${sealed?.version ?? null})`;
      process.stderr.write(sealed
        ? "Shown once here. With TOKEN_ENCRYPTION_KEY set, the account owner can also copy it later from Settings.\n"
        : "Shown once. Store it in that agent's secret store. TOKEN_ENCRYPTION_KEY was unset, so this row is hash-only.\n");
      process.stdout.write(`agent: ${agent}\nid: ${id}\ntoken: ${token}\n`);
    }
  } else if (command === "backfill") {
    if (!tokenEncryptionConfigured(encryptionKey)) {
      console.error("TOKEN_ENCRYPTION_KEY (at least 32 characters) is required for backfill");
      process.exitCode = 1;
    } else if (target !== "--dir" || !extra) {
      console.error("backfill requires --dir <directory of token files>");
      process.exitCode = 1;
    } else {
      const dir = path.resolve(extra);
      const names = await readdir(dir);
      let matched = 0;
      let skipped = 0;
      for (const name of names) {
        const file = path.join(dir, name);
        const raw = (await readFile(file, "utf8")).trim();
        if (!raw) {
          skipped += 1;
          continue;
        }
        const tokenHash = await hashBoardToken(raw);
        const sealed = await encryptBoardToken(encryptionKey, raw);
        const rows = await sql`UPDATE agent_board_tokens
          SET token_ciphertext = ${sealed.ciphertext}, token_iv = ${sealed.iv}, token_enc_version = ${sealed.version}
          WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
            AND (token_ciphertext IS NULL OR token_iv IS NULL)
          RETURNING id, agent`;
        if (rows.length) matched += rows.length;
        else skipped += 1;
      }
      process.stdout.write(`backfilled ${matched} token(s); skipped ${skipped} file(s)\n`);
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
    if (!/^tok_[a-f0-9]{16}$/.test(id) && !/^[0-9a-f-]{36}$/i.test(id)) {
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

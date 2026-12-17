import type { Sql } from "./db.ts";

/**
 * Idempotency-Key storage for agent write POSTs (PRJ-628).
 *
 * Scope is (authenticated agent, method, path, key). The first request
 * claims a row before running; on completion it stores the response
 * status/body for ~24h. A retry with the same key and body replays the
 * stored response (no duplicate resource); the same key with a different
 * body is a 409; a retry while the first request is still in flight is a
 * 409 the client can retry. Expired rows are deleted opportunistically on
 * each keyed write, so no cron is needed.
 */

/** agentWrite scopes that honour Idempotency-Key (write POSTs that create). */
export const IDEMPOTENT_SCOPES = new Set([
  "ticket-create",
  "ticket-import-many",
  "ticket-comment",
  "board-post",
  "ping-post",
  "dialog-post",
]);

export interface IdempotencyClaim {
  agent: string;
  method: string;
  path: string;
  key: string;
  requestHash: string;
}

export type IdempotencyOutcome =
  | { kind: "claimed" }
  | { kind: "replay"; status: number; body: unknown }
  | { kind: "conflict"; error: string };

export async function hashRequestBody(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function ensureTable(sql: Sql): Promise<void> {
  // Migration 0904 creates this in deploy; creating it lazily too keeps a
  // keyed write working if code ever lands ahead of the migration.
  await sql`
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      agent text NOT NULL,
      method text NOT NULL,
      path text NOT NULL,
      key text NOT NULL,
      request_hash text NOT NULL,
      response_status integer,
      response_body jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
      PRIMARY KEY (agent, method, path, key)
    )`;
  await sql`CREATE INDEX IF NOT EXISTS idempotency_keys_expires_idx ON idempotency_keys (expires_at)`;
}

/** Delete expired keys; returns how many were removed. */
export async function cleanupExpiredIdempotencyKeys(sql: Sql): Promise<number> {
  const rows = await sql`
    DELETE FROM idempotency_keys WHERE expires_at <= now() RETURNING key`;
  return rows.length;
}

export async function claimIdempotencyKey(
  sql: Sql,
  claim: IdempotencyClaim,
): Promise<IdempotencyOutcome> {
  await ensureTable(sql);
  await cleanupExpiredIdempotencyKeys(sql);
  const inserted = await sql`
    INSERT INTO idempotency_keys (agent, method, path, key, request_hash)
    VALUES (${claim.agent}, ${claim.method}, ${claim.path}, ${claim.key}, ${claim.requestHash})
    ON CONFLICT (account_id, agent, method, path, key) DO NOTHING
    RETURNING key`;
  if (inserted.length > 0) return { kind: "claimed" };

  const rows = await sql`
    SELECT request_hash, response_status, response_body
    FROM idempotency_keys
    WHERE agent = ${claim.agent} AND method = ${claim.method}
      AND path = ${claim.path} AND key = ${claim.key}`;
  const row = rows[0];
  if (!row) {
    // The row expired/was cleaned between insert and read: treat as a
    // retryable in-flight conflict rather than running twice.
    return { kind: "conflict", error: "idempotency key is in flight; retry shortly" };
  }
  if (String(row.request_hash) !== claim.requestHash) {
    return {
      kind: "conflict",
      error: "Idempotency-Key was already used with a different request body",
    };
  }
  if (row.response_status == null) {
    return { kind: "conflict", error: "idempotency key is in flight; retry shortly" };
  }
  return {
    kind: "replay",
    status: Number(row.response_status),
    body: row.response_body ?? null,
  };
}

export async function completeIdempotencyKey(
  sql: Sql,
  claim: IdempotencyClaim,
  status: number,
  body: unknown,
): Promise<void> {
  await sql`
    UPDATE idempotency_keys
    SET response_status = ${status}, response_body = ${JSON.stringify(body ?? null)}::jsonb
    WHERE agent = ${claim.agent} AND method = ${claim.method}
      AND path = ${claim.path} AND key = ${claim.key}`;
}

/** Drop a claim whose handler failed, so a genuine retry can run. */
export async function releaseIdempotencyKey(sql: Sql, claim: IdempotencyClaim): Promise<void> {
  await sql`
    DELETE FROM idempotency_keys
    WHERE agent = ${claim.agent} AND method = ${claim.method}
      AND path = ${claim.path} AND key = ${claim.key}
      AND response_status IS NULL`;
}

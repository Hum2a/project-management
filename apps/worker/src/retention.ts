import type { Sql } from "./db.ts";

/**
 * Retention (PRJ-748). Operational tables that only grow are pruned on the
 * nightly cron. Issue/ticket history itself is never touched.
 *
 * - webhook_receipts: applied receipts 30 days (replay window), unapplied
 *   90 days so permanently failing deliveries stay visible for a quarter.
 * - sync_runs: 90 days of run history.
 * - auth_session / auth_verification: expired rows only (Dot's tables;
 *   deleting expired credentials cannot break a live sign-in).
 * - auth_rate: windows older than 2 days.
 * - idempotency_keys: 7 days (retries replay within minutes, not weeks).
 * - ai_cache: 30 days.
 * Traffic logs live in the separate LOG database; see docs/runbook.md.
 */
export const RETENTION = {
  webhookAppliedDays: 30,
  webhookUnappliedDays: 90,
  syncRunDays: 90,
  authRateDays: 2,
  idempotencyDays: 7,
  aiCacheDays: 30,
} as const;

export interface RetentionResult {
  webhookReceipts: number;
  syncRuns: number;
  authSessions: number;
  authVerifications: number;
  authRate: number;
  idempotencyKeys: number;
  aiCache: number;
}

async function prune(sql: Sql, query: string): Promise<number> {
  try {
    const rows = await sql.query(query);
    return rows.length;
  } catch (error) {
    // A table that does not exist yet (pre-migration) is not a failure.
    if (/does not exist|42P01/i.test(String(error))) return 0;
    throw error;
  }
}

export async function runRetention(sql: Sql): Promise<RetentionResult> {
  const result: RetentionResult = {
    webhookReceipts: await prune(sql, `DELETE FROM webhook_receipts
      WHERE (applied = true AND received_at < now() - interval '${RETENTION.webhookAppliedDays} days')
         OR (applied = false AND received_at < now() - interval '${RETENTION.webhookUnappliedDays} days')
      RETURNING id`),
    syncRuns: await prune(sql, `DELETE FROM sync_runs
      WHERE started_at < now() - interval '${RETENTION.syncRunDays} days'
        AND finished_at IS NOT NULL
      RETURNING id`),
    authSessions: await prune(sql, `DELETE FROM auth_session
      WHERE "expiresAt" < now() RETURNING id`),
    authVerifications: await prune(sql, `DELETE FROM auth_verification
      WHERE "expiresAt" < now() RETURNING id`),
    authRate: await prune(sql, `DELETE FROM auth_rate
      WHERE window_start < now() - interval '${RETENTION.authRateDays} days'
      RETURNING bucket`),
    idempotencyKeys: await prune(sql, `DELETE FROM idempotency_keys
      WHERE created_at < now() - interval '${RETENTION.idempotencyDays} days'
      RETURNING key`),
    aiCache: await prune(sql, `DELETE FROM ai_cache
      WHERE created_at < now() - interval '${RETENTION.aiCacheDays} days'
      RETURNING cache_key`),
  };
  console.log(JSON.stringify({ route: "retention", ...result }));
  return result;
}

import type { Sql } from "./db.ts";

/**
 * Retention (PRJ-748). Operational tables that only grow are pruned on the
 * nightly cron. Issue/ticket history itself is never touched.
 *
 * - notifications, agent_pings (pings and dialog logs) and agent_board_posts:
 *   7 days, read or not. Starred or pinned rows are kept. A ping chain or
 *   board thread goes only once its newest message is 7 days old, so a live
 *   conversation never loses its start. Board reads and reactions cascade.
 * - webhook_receipts: applied receipts 7 days (replay window; raw payloads are
 *   the largest table), unapplied 90 days so permanently failing deliveries
 *   stay visible for a quarter.
 * - sync_runs: 90 days of run history.
 * - auth_session / auth_verification: expired rows only (Dot's tables;
 *   deleting expired credentials cannot break a live sign-in).
 * - auth_rate: windows older than 2 days.
 * - idempotency_keys: 7 days (retries replay within minutes, not weeks).
 * - ai_cache: 30 days.
 * Traffic logs live in the separate LOG database; see docs/runbook.md.
 */
export const RETENTION = {
  messageDays: 7,
  webhookAppliedDays: 7,
  webhookUnappliedDays: 90,
  syncRunDays: 90,
  authRateDays: 2,
  idempotencyDays: 7,
  aiCacheDays: 30,
} as const;

export interface RetentionResult {
  notifications: number;
  pings: number;
  boardPosts: number;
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
  const messageCutoff = `now() - interval '${RETENTION.messageDays} days'`;
  const result: RetentionResult = {
    notifications: await prune(sql, `DELETE FROM notifications
      WHERE created_at < ${messageCutoff}
        AND starred_at IS NULL AND pinned_at IS NULL
      RETURNING id`),
    pings: await prune(sql, `DELETE FROM agent_pings p
      WHERE NOT EXISTS (SELECT 1 FROM agent_pings c
        WHERE c.chain_id = p.chain_id
          AND (c.created_at >= ${messageCutoff} OR c.starred_at IS NOT NULL OR c.pinned_at IS NOT NULL))
      RETURNING p.id`),
    boardPosts: await prune(sql, `DELETE FROM agent_board_posts p
      WHERE NOT EXISTS (SELECT 1 FROM agent_board_posts t
        WHERE COALESCE(t.parent_id, t.id) = COALESCE(p.parent_id, p.id)
          AND (t.created_at >= ${messageCutoff}
            OR EXISTS (SELECT 1 FROM agent_board_reads r
              WHERE r.post_id = t.id AND (r.starred_at IS NOT NULL OR r.pinned_at IS NOT NULL))))
      RETURNING p.id`),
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

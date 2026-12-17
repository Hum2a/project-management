import { currentAccount } from "./account-scope.ts";
import { draftColumn } from "./draft.ts";
import {
  AGENT_IDENTITIES,
  agentIdentity,
  agentKeysMatching,
  agentMatchesSearch,
  groupAgentsByProduct,
  applyFieldset,
  briefCiState,
  bucketDurations,
  buildBlockersReport,
  calendarDay,
  canonicalAgentKey,
  canonicalAgentSql,
  classifySearch,
  compareBriefWork,
  headlineOptions,
  likePattern,
  parseMetaInclude,
  parsePendingPage,
  type MetaSection,
  completionStreak,
  DEFAULT_TIME_ZONE,
  fieldsetEcho,
  isPullRequestUrl,
  issueFilterSql,
  issuesToCsv,
  issuePageSize,
  priorityLabel,
  projectAttentionReasons,
  projectEta,
  projectHealth,
  relationFromSide,
  KNOWN_AGENTS,
  median,
  resolveScope,
  resolveTimeZone,
  STALE_AFTER_MS,
  suggestProjectNextActions,
  type BlockerEdgeInput,
  type BlockerIssueInput,
  type BlockersReport,
  type InsightIssue,
  type InsightProject,
  type ParsedFieldset,
  type ResolvedScope,
  REVIEW_BUCKETS,
  bucketCounts,
  bucketPulls,
  reviewBucket,
  reviewChecklist,
  type ReviewBucket,
} from "@pm/core";
import { agentSql, timeSql } from "./analytics.ts";
import { day, nullableNum, num, text, readAll, type Sql } from "./db.ts";
import { attachmentsForIssue } from "./attachments.ts";
import { readFilter, sourceSql, statsSql, type ReadFilter } from "./filter.ts";

import { ALL, zoneName, weekStartSql, localTs, dayIsNext, REVIEW_AT_WEEK, ISSUE_COLUMNS, issueItem, ISSUE_FROM } from "./read-shared.ts";

/** Blockers reads (PRJ-755). */
const BLOCKERS_CACHE_MS = 30_000;
const blockersCache = new Map<string, { expires: number; body: BlockersReport }>();

function cachedBlockers(key: string): BlockersReport | null {
  const hit = blockersCache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    blockersCache.delete(key);
    return null;
  }
  return hit.body;
}

const OPEN_BLOCKED_SQL = `i.blocked
  AND i.deleted_at IS NULL
  AND COALESCE(i.state_type, '') NOT IN ('completed', 'canceled')
  AND COALESCE(i.counts_in_stats, true)
  AND COALESCE(i.kind, 'issue') <> 'pull_request'`;
const BLOCKER_ID_SQL = `CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END`;
const BLOCKED_ID_SQL = `CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END`;

export async function blockersReport(
  sql: Sql,
  filter: { agent: string | null; project: string | null },
  now = new Date(),
): Promise<BlockersReport> {
  // The account is part of the key: this cache outlives the request, so
  // without it one account could be handed another account's report.
  const cacheKey = `${currentAccount()}\0${filter.agent ?? ""}\0${filter.project ?? ""}`;
  const cached = cachedBlockers(cacheKey);
  if (cached) return cached;

  const [syncRows, matched] = await Promise.all([
    sql`SELECT updated_at, (SELECT max(updated_at) FROM issues) AS issues_updated_at FROM sync_state WHERE id = 1`,
    filter.project
      ? sql`SELECT id FROM projects WHERE id = ${filter.project} OR slug = ${filter.project} OR lower(name) = lower(${filter.project})`
      : Promise.resolve(null),
  ]);
  const lastSyncAt = text(syncRows[0]?.updated_at);
  // Stable generatedAt (batch 6): the newest data the report reflects,
  // not wall-clock time, so an unchanged report keeps its ETag instead
  // of churning every cache expiry.
  const generatedAt = text(syncRows[0]?.issues_updated_at) ?? lastSyncAt ?? now.toISOString();
  const projectIds = matched == null ? null : matched.map((row) => String(row.id));
  if (projectIds && projectIds.length === 0) {
    return storeBlockers(cacheKey, buildBlockersReport({
      issues: [],
      edges: [],
      generatedAt,
      lastSyncAt,
      agent: filter.agent,
      project: filter.project,
      projectIds,
    }));
  }

  const [issueRows, edgeRows] = await Promise.all([
    sql`WITH open_blocked AS (
        SELECT id FROM issues i WHERE ${sql.unsafe(OPEN_BLOCKED_SQL)}
      ),
      edges AS (
        SELECT DISTINCT ${sql.unsafe(BLOCKER_ID_SQL)} AS blocker_id, ${sql.unsafe(BLOCKED_ID_SQL)} AS blocked_id
        FROM issue_relations r
        WHERE lower(r.type) = 'blocks'
          AND r.related_issue_id IS NOT NULL
          AND (${sql.unsafe(BLOCKED_ID_SQL)}) IN (SELECT id FROM open_blocked)
          AND (${sql.unsafe(BLOCKER_ID_SQL)}) IS NOT NULL
      )
      SELECT i.id,
        COALESCE(NULLIF(btrim(i.display_id), ''), 'linear:' || COALESCE(i.identifier, i.id)) AS identifier,
        i.title, i.url, i.state_name, i.state_type, i.project_id, p.name AS project_name,
        i.agent_key, i.blocked, i.deleted_at, i.counts_in_stats, i.kind
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND (
          i.id IN (SELECT id FROM open_blocked)
          OR i.id IN (SELECT blocker_id FROM edges)
        )`,
    sql`WITH open_blocked AS (
        SELECT id FROM issues i WHERE ${sql.unsafe(OPEN_BLOCKED_SQL)}
      )
      SELECT DISTINCT ${sql.unsafe(BLOCKER_ID_SQL)} AS blocker_id, ${sql.unsafe(BLOCKED_ID_SQL)} AS blocked_id
      FROM issue_relations r
      WHERE lower(r.type) = 'blocks'
        AND r.related_issue_id IS NOT NULL
        AND (${sql.unsafe(BLOCKED_ID_SQL)}) IN (SELECT id FROM open_blocked)
        AND (${sql.unsafe(BLOCKER_ID_SQL)}) IS NOT NULL`,
  ]);

  const issues: BlockerIssueInput[] = issueRows.map((row) => ({
    id: String(row.id),
    identifier: text(row.identifier) ?? String(row.id),
    title: text(row.title),
    url: text(row.url),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    agent: canonicalAgentKey(text(row.agent_key)),
    blocked: row.blocked === true,
    deleted: row.deleted_at != null,
    countsInStats: row.counts_in_stats !== false,
    kind: text(row.kind),
  }));
  const edges: BlockerEdgeInput[] = edgeRows.map((row) => ({
    blockerId: text(row.blocker_id) ?? "",
    blockedId: text(row.blocked_id) ?? "",
  }));
  return storeBlockers(cacheKey, buildBlockersReport({
    issues,
    edges,
    generatedAt,
    lastSyncAt,
    agent: filter.agent,
    project: filter.project,
    projectIds,
  }));
}

function storeBlockers(key: string, body: BlockersReport): BlockersReport {
  blockersCache.set(key, { expires: Date.now() + BLOCKERS_CACHE_MS, body });
  if (blockersCache.size > 32) {
    const oldest = [...blockersCache.entries()].sort((a, b) => a[1].expires - b[1].expires)[0];
    if (oldest) blockersCache.delete(oldest[0]);
  }
  return body;
}

export async function syncHealth(sql: Sql) {
  const rows = await sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`;
  const row = rows[0];
  const cursor = row?.cursor && typeof row.cursor === "object" ? (row.cursor as { phase?: string }) : {};
  const webhooks = await sql`SELECT
      max(received_at) AS last_received,
      count(*) FILTER (WHERE received_at >= now() - interval '24 hours')::int AS last_day,
      count(*) FILTER (WHERE applied = false)::int AS unapplied
    FROM webhook_receipts`;
  const hook = webhooks[0] ?? {};
  let runs: { id: string; startedAt: string | null; finishedAt: string | null; trigger: string | null; startPhase: string | null; endPhase: string | null; requests: number; error: string | null }[] = [];
  let reconciliation: { checkedAt: string | null; linearCount: number | null; archiveCount: number | null; missingIds: unknown; staleIds: unknown } | null = null;
  try {
    const runRows = await sql`SELECT id, started_at, finished_at, trigger, start_phase, end_phase, requests, error
      FROM sync_runs ORDER BY started_at DESC LIMIT 50`;
    runs = runRows.map((item) => ({
      id: String(item.id),
      startedAt: text(item.started_at),
      finishedAt: text(item.finished_at),
      trigger: text(item.trigger),
      startPhase: text(item.start_phase),
      endPhase: text(item.end_phase),
      requests: num(item.requests),
      error: text(item.error),
    }));
  } catch {
    runs = [];
  }
  try {
    const recon = await sql`SELECT checked_at, linear_count, archive_count, missing_ids, stale_ids
      FROM reconciliations ORDER BY checked_at DESC LIMIT 1`;
    const latest = recon[0];
    if (latest) {
      reconciliation = {
        checkedAt: text(latest.checked_at),
        linearCount: latest.linear_count == null ? null : num(latest.linear_count),
        archiveCount: latest.archive_count == null ? null : num(latest.archive_count),
        missingIds: latest.missing_ids ?? [],
        staleIds: latest.stale_ids ?? [],
      };
    }
  } catch {
    reconciliation = null;
  }
  const lastWebhook = text(hook.last_received);
  const updatedAt = text(row?.updated_at);
  const lastError = text(row?.last_error);
  const recentIssue = await sql`SELECT max(updated_at) AS updated_at FROM issues WHERE deleted_at IS NULL`;
  const issueUpdated = text(recentIssue[0]?.updated_at);
  const alerts: { level: "amber" | "red"; message: string }[] = [];
  if (lastError) alerts.push({ level: "red", message: "The last sync stored an error." });
  const sourceErrors = await sql`SELECT id, last_error FROM sources WHERE last_error IS NOT NULL ORDER BY id LIMIT 10`;
  for (const item of sourceErrors) {
    const id = text(item.id);
    const message = text(item.last_error);
    if (id && message) alerts.push({ level: "red", message: `${id}: ${message}` });
  }
  let failingReceipts: { id: string; type: string | null; attempts: number; lastError: string | null }[] = [];
  try {
    const failing = await sql`SELECT id, type, attempt_count, last_error FROM webhook_receipts
      WHERE applied = false AND attempt_count >= 5 ORDER BY received_at ASC LIMIT 10`;
    failingReceipts = failing.map((item) => ({
      id: String(item.id),
      type: text(item.type),
      attempts: num(item.attempt_count),
      lastError: text(item.last_error),
    }));
    for (const receipt of failingReceipts) {
      alerts.push({
        level: "red",
        message: `Webhook receipt ${receipt.id} (${receipt.type ?? "unknown"}) failed ${receipt.attempts} replay attempts: ${receipt.lastError ?? "unknown error"}`,
      });
    }
  } catch {
    failingReceipts = [];
  }
  const webhookMs = lastWebhook ? Date.now() - Date.parse(lastWebhook) : Number.POSITIVE_INFINITY;
  const issueMs = issueUpdated ? Date.now() - Date.parse(issueUpdated) : Number.POSITIVE_INFINITY;
  if (webhookMs > 48 * 3_600_000 && issueMs <= 48 * 3_600_000) {
    alerts.push({ level: "amber", message: "Webhooks have been quiet for 48 hours while issues in the archive changed." });
  }
  if (reconciliation && reconciliation.linearCount != null && reconciliation.archiveCount != null) {
    const missing = Array.isArray(reconciliation.missingIds) ? reconciliation.missingIds.length : 0;
    const stale = Array.isArray(reconciliation.staleIds) ? reconciliation.staleIds.length : 0;
    if (missing > 0 || stale > 0 || reconciliation.linearCount !== reconciliation.archiveCount) {
      alerts.push({ level: "amber", message: `Reconciliation drift: ${missing} missing, ${stale} stale.` });
    }
  }
  const freshest = [lastWebhook, updatedAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const ageMs = freshest ? Date.now() - Date.parse(freshest) : null;
  const level = lastError ? "red" : ageMs == null ? "red" : ageMs <= 24 * 3_600_000 ? "green" : ageMs <= 72 * 3_600_000 ? "amber" : "red";
  return {
    phase: cursor.phase ?? "teams",
    done: cursor.phase === "done",
    githubStatus: text(row?.github_status) ?? "unknown",
    lastError,
    updatedAt,
    lastWebhookAt: lastWebhook,
    webhooksLast24h: num(hook.last_day),
    unappliedReceipts: num(hook.unapplied),
    failingReceipts,
    freshness: level,
    runs,
    reconciliation,
    alerts,
  };
}

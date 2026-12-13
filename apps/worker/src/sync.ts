import {
  INITIAL_CURSOR,
  pruneGithubPending,
  runSyncSlice,
  type ChangeSet,
  type LabelRef,
  type SyncCursor,
} from "@pm/core";
import { applyChangeSet, getSql, runStatements, text, type Sql } from "./db.ts";
import { runDigestCron } from "./digest.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";

const NIGHTLY = "0 3 * * *";

interface SyncRow {
  cursor: SyncCursor;
  github_status: string;
  last_error: string | null;
  updated_at: string | null;
}

function asCursor(value: unknown): SyncCursor {
  const record = value && typeof value === "object" ? (value as Partial<SyncCursor>) : {};
  if (record.phase == null) return { ...INITIAL_CURSOR };
  return {
    phase: record.phase,
    after: record.after ?? null,
    extras: Array.isArray(record.extras) ? record.extras : [],
    githubPage: record.githubPage ?? 1,
    githubStartedAt: record.githubStartedAt ?? null,
  };
}

export async function loadSync(sql: Sql): Promise<SyncRow> {
  await sql`INSERT INTO sync_state (id, cursor, github_status)
    VALUES (1, ${JSON.stringify(INITIAL_CURSOR)}::jsonb, 'unknown')
    ON CONFLICT (id) DO NOTHING`;
  const rows = await sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`;
  const row = rows[0] ?? {};
  return {
    cursor: asCursor(row.cursor),
    github_status: text(row.github_status) ?? "unknown",
    last_error: text(row.last_error),
    updated_at: text(row.updated_at),
  };
}

async function loadCatalog(sql: Sql): Promise<LabelRef[]> {
  const rows = await sql`SELECT id, name, parent_id, is_group FROM labels WHERE deleted_at IS NULL`;
  return rows.map((row) => ({
    id: String(row.id),
    name: text(row.name) ?? "",
    parentId: text(row.parent_id),
    isGroup: row.is_group === true,
  }));
}

export async function saveSync(
  sql: Sql,
  cursor: SyncCursor,
  githubStatus: string | null,
  error: string | null,
): Promise<void> {
  await sql`UPDATE sync_state SET
    cursor = ${JSON.stringify(cursor)}::jsonb,
    github_status = COALESCE(${githubStatus}, github_status),
    last_error = ${error},
    updated_at = now()
    WHERE id = 1`;
}

export async function executeSync(env: Env, options: { nightly?: boolean; restart?: boolean } = {}): Promise<{
  phase: SyncCursor["phase"];
  done: boolean;
  paused: boolean;
  requests: number;
  githubStatus: string;
  error: string | null;
}> {
  if (!env.DATABASE_URL || !env.LINEAR_API_KEY) {
    return {
      phase: "teams",
      done: false,
      paused: false,
      requests: 0,
      githubStatus: "unknown",
      error: "DATABASE_URL and LINEAR_API_KEY are required",
    };
  }
  const sql = getSql(env.DATABASE_URL);
  const state = await loadSync(sql);
  let cursor = state.cursor;
  if (options.restart || (options.nightly && cursor.phase === "done")) cursor = { ...INITIAL_CURSOR, extras: [] };
  const trigger = options.nightly ? "cron" : options.restart ? "manual" : "continue";
  const runId = await startSyncRun(sql, trigger, cursor.phase);
  const catalog = await loadCatalog(sql);
  let result;
  try {
    result = await runSyncSlice({
      apiKey: env.LINEAR_API_KEY,
      githubToken: env.GITHUB_TOKEN || null,
      cursor,
      catalog,
      maxRequests: 8,
    });
  } catch (error) {
    const message = publicError(error);
    await saveSync(sql, cursor, null, message);
    await finishSyncRun(sql, runId, cursor.phase, 0, message);
    return { phase: cursor.phase, done: false, paused: false, requests: 0, githubStatus: state.github_status, error: message };
  }
  for (const batch of result.batches) {
    await applyChangeSet(sql, batch as ChangeSet);
  }
  if (result.githubStatus === "ok" && result.cursor.githubStartedAt) {
    await runStatements(sql, [pruneGithubPending(result.cursor.githubStartedAt)]);
  }
  const githubStatus = result.githubStatus === "not-run" ? null : result.githubStatus;
  await saveSync(sql, result.cursor, githubStatus, result.error ?? null);
  await finishSyncRun(sql, runId, result.cursor.phase, result.requests, result.error ? publicError(result.error) : null);
  if (options.nightly && result.done) await recordArchiveCount(sql);
  return {
    phase: result.cursor.phase,
    done: result.done,
    paused: result.paused,
    requests: result.requests,
    githubStatus: result.githubStatus === "not-run" ? state.github_status : result.githubStatus,
    error: result.error ?? null,
  };
}

export async function runScheduled(controller: ScheduledController, env: Env): Promise<void> {
  try {
    await runDigestCron(controller.cron, env);
  } catch (error) {
    console.error("digest cron failed", publicError(error));
  }
  if (!env.DATABASE_URL || !env.LINEAR_API_KEY) return;
  const sql = getSql(env.DATABASE_URL);
  const state = await loadSync(sql);
  const nightly = controller.cron === NIGHTLY;
  if (!nightly && state.cursor.phase === "done") return;
  await executeSync(env, { nightly });
}

async function startSyncRun(sql: Sql, trigger: string, phase: string): Promise<string | null> {
  try {
    const rows = await sql`INSERT INTO sync_runs (trigger, start_phase, requests) VALUES (${trigger}, ${phase}, 0) RETURNING id`;
    return rows[0] ? String(rows[0].id) : null;
  } catch (error) {
    if (!missingRelation(error)) throw error;
    return null;
  }
}

async function finishSyncRun(sql: Sql, id: string | null, phase: string, requests: number, error: string | null): Promise<void> {
  if (!id) return;
  try {
    await sql`UPDATE sync_runs SET finished_at = now(), end_phase = ${phase}, requests = ${requests}, error = ${error} WHERE id = ${id}::bigint`;
  } catch (caught) {
    if (!missingRelation(caught)) throw caught;
  }
}

async function recordArchiveCount(sql: Sql): Promise<void> {
  try {
    const rows = await sql`SELECT count(*)::int AS archive_count FROM issues WHERE deleted_at IS NULL`;
    const archiveCount = rows[0]?.archive_count ?? 0;
    await sql`INSERT INTO reconciliations (linear_count, archive_count, missing_ids, stale_ids, note)
      VALUES (NULL, ${archiveCount}, '[]'::jsonb, '[]'::jsonb, 'archive count only; linear comparison is a later slice')`;
  } catch (error) {
    if (!missingRelation(error)) throw error;
  }
}

function missingRelation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("42P01") || /does not exist/i.test(message);
}

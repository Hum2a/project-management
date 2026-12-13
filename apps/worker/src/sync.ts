import {
  INITIAL_CURSOR,
  initialGithubCursor,
  parseAgentMap,
  parseGithubSources,
  providerFor,
  pruneGithubPending,
  type ChangeSet,
  type LabelRef,
  type SyncCursor,
  type TicketRef,
} from "@pm/core";
import { applyChangeSet, getSql, runStatements, text, type Sql } from "./db.ts";
import { runDigestCron } from "./digest.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";

const NIGHTLY = "0 3 * * *";

interface SourceRow {
  id: string;
  kind: string;
  name: string;
  config: Record<string, unknown>;
  sync_state: Record<string, unknown>;
  last_error: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export async function loadSync(sql: Sql): Promise<{ cursor: SyncCursor; github_status: string; last_error: string | null; updated_at: string | null }> {
  await sql`INSERT INTO sync_state (id, cursor, github_status)
    VALUES (1, ${JSON.stringify(INITIAL_CURSOR)}::jsonb, 'unknown')
    ON CONFLICT (id) DO NOTHING`;
  const rows = await sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`;
  const row = rows[0] ?? {};
  const cursor = asRecord(row.cursor);
  return {
    cursor: {
      phase: (cursor.phase as SyncCursor["phase"]) ?? "teams",
      after: typeof cursor.after === "string" ? cursor.after : null,
      extras: Array.isArray(cursor.extras) ? (cursor.extras as SyncCursor["extras"]) : [],
      githubPage: typeof cursor.githubPage === "number" ? cursor.githubPage : 1,
      githubStartedAt: typeof cursor.githubStartedAt === "string" ? cursor.githubStartedAt : null,
    },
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

async function loadKnown(sql: Sql): Promise<TicketRef[]> {
  const rows = await sql`SELECT id, identifier, display_id, title, url, source_kind FROM issues`;
  return rows.map((row) => ({
    id: String(row.id),
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    title: text(row.title),
    url: text(row.url),
    sourceKind: text(row.source_kind) ?? "linear",
  }));
}

function plannedSources(env: Env): { id: string; kind: string; name: string; config: Record<string, unknown> }[] {
  const plans = [{ id: "linear", kind: "linear", name: "Linear", config: {} as Record<string, unknown> }];
  const specs = parseGithubSources(env.GITHUB_SOURCES);
  if (specs.length === 0 && env.GITHUB_TOKEN) {
    plans.push({ id: "github:pending", kind: "github", name: "GitHub linear-pending", config: { mode: "pending" } });
  }
  for (const spec of specs) {
    if (spec.repo) {
      const name = `${spec.owner}/${spec.repo}`;
      plans.push({ id: `github:${name}`, kind: "github", name, config: { owner: spec.owner, repo: spec.repo } });
    } else {
      plans.push({ id: `github:${spec.owner}`, kind: "github", name: spec.owner, config: { owner: spec.owner, repo: null } });
    }
  }
  return plans;
}

async function ensureSources(sql: Sql, env: Env): Promise<void> {
  for (const plan of plannedSources(env)) {
    const cursor = plan.kind === "linear"
      ? { ...INITIAL_CURSOR, extras: [] }
      : initialGithubCursor({
          owner: typeof plan.config.owner === "string" ? plan.config.owner : null,
          repo: typeof plan.config.repo === "string" ? plan.config.repo : null,
          mode: typeof plan.config.mode === "string" ? plan.config.mode : null,
        });
    await sql`INSERT INTO sources (id, kind, name, config, sync_state)
      VALUES (${plan.id}, ${plan.kind}, ${plan.name}, ${JSON.stringify(plan.config)}::jsonb, ${JSON.stringify({ backfill: cursor })}::jsonb)
      ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, name = EXCLUDED.name`;
  }
}

async function listSources(sql: Sql, sourceId: string | null): Promise<SourceRow[]> {
  const rows = sourceId
    ? await sql`SELECT id, kind, name, config, sync_state, last_error FROM sources WHERE id = ${sourceId}`
    : await sql`SELECT id, kind, name, config, sync_state, last_error FROM sources ORDER BY kind, name`;
  return rows.map((row) => ({
    id: String(row.id),
    kind: text(row.kind) ?? "linear",
    name: text(row.name) ?? String(row.id),
    config: asRecord(row.config),
    sync_state: asRecord(row.sync_state),
    last_error: text(row.last_error),
  }));
}

function backfillOf(source: SourceRow): unknown {
  const state = source.sync_state;
  if (state.backfill) return state.backfill;
  if (typeof state.phase === "string") return state;
  if (source.kind === "linear") return { ...INITIAL_CURSOR, extras: [] };
  return initialGithubCursor({
    owner: typeof source.config.owner === "string" ? source.config.owner : null,
    repo: typeof source.config.repo === "string" ? source.config.repo : null,
    mode: typeof source.config.mode === "string" ? source.config.mode : null,
  });
}

function isDone(cursor: unknown): boolean {
  const record = asRecord(cursor);
  return record.phase === "done" || record.done === true;
}

export async function executeSync(
  env: Env,
  options: { nightly?: boolean; restart?: boolean; sourceId?: string } = {},
): Promise<{
  phase: string;
  done: boolean;
  paused: boolean;
  requests: number;
  githubStatus: string;
  error: string | null;
}> {
  if (!env.DATABASE_URL) {
    return { phase: "teams", done: false, paused: false, requests: 0, githubStatus: "unknown", error: "DATABASE_URL is required" };
  }
  const sql = getSql(env.DATABASE_URL);
  const trigger = options.nightly ? "cron" : options.restart ? "manual" : "continue";
  const runId = await startSyncRun(sql, trigger, options.sourceId ?? "sources");
  await ensureSources(sql, env);
  const sources = await listSources(sql, options.sourceId ?? null);
  const catalog = await loadCatalog(sql);
  const known = await loadKnown(sql);
  const agentMap = parseAgentMap(env.GITHUB_AGENT_MAP);
  let requests = 0;
  let paused = false;
  let done = true;
  let phase = "done";
  let error: string | null = null;
  let githubStatus = "unknown";

  for (const source of sources) {
    if (requests >= 8) break;
    const provider = providerFor(source.kind);
    if (!provider) continue;
    if (source.kind === "linear" && !env.LINEAR_API_KEY) {
      error = error ?? "LINEAR_API_KEY is required";
      continue;
    }
    if (source.kind === "github" && !env.GITHUB_TOKEN) {
      githubStatus = "skipped";
      continue;
    }
    let backfill = backfillOf(source);
    if (options.restart || options.nightly) {
      backfill = source.kind === "linear"
        ? { ...INITIAL_CURSOR, extras: [] }
        : initialGithubCursor({
            owner: typeof source.config.owner === "string" ? source.config.owner : null,
            repo: typeof source.config.repo === "string" ? source.config.repo : null,
            mode: typeof source.config.mode === "string" ? source.config.mode : null,
          });
    }
    const incremental = !options.restart && !options.nightly && isDone(backfill);
    const cursor = incremental
      ? { ...source.sync_state, backfill }
      : backfill;
    let result;
    try {
      result = incremental
        ? await provider.fetchIncremental({
            source,
            cursor,
            credentials: { token: env.GITHUB_TOKEN, apiKey: env.LINEAR_API_KEY },
            catalog,
            agentMap,
            knownTickets: known,
            maxRequests: Math.max(1, 8 - requests),
          })
        : await provider.fetchBackfillPage({
            source,
            cursor: backfill,
            credentials: { token: env.GITHUB_TOKEN, apiKey: env.LINEAR_API_KEY },
            catalog,
            agentMap,
            knownTickets: known,
            maxRequests: Math.max(1, 8 - requests),
          });
    } catch (caught) {
      const message = publicError(caught);
      await sql`UPDATE sources SET last_error = ${message}, last_sync_at = now() WHERE id = ${source.id}`;
      error = message;
      continue;
    }
    await applyChangeSet(sql, result.change as ChangeSet);
    const nextState = incremental
      ? asRecord(result.cursor)
      : { ...source.sync_state, backfill: result.cursor };
    await sql`UPDATE sources SET sync_state = ${JSON.stringify(nextState)}::jsonb, last_error = ${result.error ?? null}, last_sync_at = now() WHERE id = ${source.id}`;
    for (const found of result.discovered ?? []) {
      const foundConfig = found.config;
      const foundCursor = initialGithubCursor({
        owner: typeof foundConfig.owner === "string" ? foundConfig.owner : null,
        repo: typeof foundConfig.repo === "string" ? foundConfig.repo : null,
      });
      await sql`INSERT INTO sources (id, kind, name, config, sync_state)
        VALUES (${found.id}, ${found.kind}, ${found.name}, ${JSON.stringify(found.config)}::jsonb, ${JSON.stringify({ backfill: foundCursor })}::jsonb)
        ON CONFLICT (id) DO NOTHING`;
    }
    if (source.id === "github:pending" && isDone(incremental ? asRecord(result.cursor).incremental ?? result.cursor : result.cursor)) {
      const started = asRecord(incremental ? asRecord(result.cursor).incremental : result.cursor).startedAt;
      if (typeof started === "string") await runStatements(sql, [pruneGithubPending(started)]);
      githubStatus = "ok";
    }
    if (source.kind === "github" && githubStatus === "unknown") githubStatus = result.error ? "unknown" : "ok";
    requests += result.requests;
    paused = paused || result.paused;
    done = done && result.done;
    phase = result.done ? phase : source.id;
    if (result.error) error = result.error;
    if (source.kind === "linear") {
      const legacy = asRecord(nextState.backfill ?? nextState);
      await sql`UPDATE sync_state SET cursor = ${JSON.stringify(legacy.phase ? legacy : INITIAL_CURSOR)}::jsonb, last_error = ${result.error ?? null}, github_status = COALESCE(${githubStatus === "unknown" ? null : githubStatus}, github_status), updated_at = now() WHERE id = 1`;
    }
  }

  await finishSyncRun(sql, runId, phase, requests, error);
  if (options.nightly && done) await recordArchiveCount(sql);
  return { phase, done, paused, requests, githubStatus, error };
}

export async function runScheduled(controller: ScheduledController, env: Env): Promise<void> {
  try {
    await runDigestCron(controller.cron, env);
  } catch (error) {
    console.error("digest cron failed", publicError(error));
  }
  if (!env.DATABASE_URL) return;
  const nightly = controller.cron === NIGHTLY;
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

export async function resetSource(sql: Sql, sourceId: string): Promise<void> {
  const rows = await sql`SELECT kind, config FROM sources WHERE id = ${sourceId}`;
  const row = rows[0];
  if (!row) return;
  const config = asRecord(row.config);
  const cursor = text(row.kind) === "linear"
    ? { ...INITIAL_CURSOR, extras: [] }
    : initialGithubCursor({
        owner: typeof config.owner === "string" ? config.owner : null,
        repo: typeof config.repo === "string" ? config.repo : null,
        mode: typeof config.mode === "string" ? config.mode : null,
      });
  await sql`UPDATE sources SET sync_state = ${JSON.stringify({ backfill: cursor })}::jsonb, last_error = NULL WHERE id = ${sourceId}`;
}

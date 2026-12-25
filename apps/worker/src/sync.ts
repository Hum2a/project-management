import {
  diffArchive,
  githubWebhookChange,
  INITIAL_CURSOR,
  initialGithubCursor,
  LINEAR_GRAPHQL_URL,
  linearApiKey,
  parseAgentMap,
  githubExcludeRepos,
  githubRepoExcluded,
  parseGithubSources,
  linearWorkspacesConfigIgnored,
  planLinearSources,
  providerFor,
  pruneGithubPending,
  readEnvSecret,
  linearWorkspaceSpecs,
  linearWorkspaceBySlug,
  linearWorkspaceFromPayload,
  parseWebhook,
  PRIMARY_LINEAR_WORKSPACE,
  type ChangeSet,
  type LabelRef,
  type SyncCursor,
  type SyncExtra,
  type TicketRef,
} from "@pm/core";
import { applyChangeSet, getSql, getSystemSql, runStatements, text, type Sql } from "./db.ts";
import { OWNER_ACCOUNT, withAccount } from "./account-scope.ts";
import { decryptCredential } from "./connections.ts";
import { runDigestCron } from "./digest.ts";
import { runInsightCron } from "./narratives.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";
import { sweepBlockerPingsSafe } from "./blocker-pings.ts";
import { importLinear, importPending, recomputeNativeBlocked } from "./tickets.ts";
import { alertHumza } from "./alerts.ts";
import { runRetention } from "./retention.ts";
import { sweepWebhookRetries } from "./outbound-webhooks.ts";

const NIGHTLY = "0 3 * * *";

/**
 * A scheduled invocation cannot outlive the platform limit (15 minutes).
 * A run row older than this was killed or threw before finish, and must not
 * keep later crons from starting another slice.
 */
export const SYNC_RUN_STALE_MS = 16 * 60 * 1000;

const GITHUB_RECEIPT_TYPES = [
  "issues",
  "issue_comment",
  "pull_request",
  "pull_request_review",
  "check_run",
  "check_suite",
  "workflow_run",
] as const;

/** Quarter-hour crons retry while a source still has an error, even after the legacy cursor is done. */
export function scheduledShouldSync(
  cursorPhase: string | null,
  sourceError: boolean,
  nightly: boolean,
  missingPlannedSource = false,
  unfinishedIncremental = false,
): boolean {
  if (nightly) return true;
  if (missingPlannedSource) return true;
  if (unfinishedIncremental) return true;
  if (cursorPhase !== "done") return true;
  return sourceError;
}

/** Cursor written when a nightly or restart backfill begins. */
export function initialBackfillFor(source: { kind: string; config: Record<string, unknown> }): unknown {
  if (source.kind === "linear") return { ...INITIAL_CURSOR, extras: [] };
  return initialGithubCursor({
    owner: typeof source.config.owner === "string" ? source.config.owner : null,
    repo: typeof source.config.repo === "string" ? source.config.repo : null,
    mode: typeof source.config.mode === "string" ? source.config.mode : null,
  });
}

/** Persist a fresh backfill cursor so a later continuation can visit every source. */
export function resetSyncState(source: { kind: string; config: Record<string, unknown>; sync_state: Record<string, unknown> }): Record<string, unknown> {
  return { ...source.sync_state, backfill: initialBackfillFor(source), after: null };
}

/** Linear API key for a source id, including extra workspaces such as linear:lifesmart. */
export function linearKeyForSource(env: Env, sourceId: string): string {
  const spec = linearWorkspaceSpecs(env.LINEAR_WORKSPACES).find((item) => item.id === sourceId);
  return linearApiKey(spec ? readEnvSecret(env, spec.apiKeyEnv) : sourceId === "linear" ? env.LINEAR_API_KEY : undefined);
}

/** An unfinished run is stale once it is older than the worker can still be executing it. */
export function isStaleSyncRun(startedAt: string, finishedAt: string | null, now: number, staleMs = SYNC_RUN_STALE_MS): boolean {
  if (finishedAt) return false;
  const started = Date.parse(startedAt);
  return Number.isFinite(started) && now - started >= staleMs;
}

/** Primary Linear errors stay unprefixed. Other workspaces are named so /api/sync can show them. */
export function formatSyncSourceError(sourceId: string, message: string): string {
  return sourceId === "linear" ? message : `${sourceId}: ${message}`;
}

export function linearSourceMissing(wanted: readonly string[], present: readonly string[]): boolean {
  const have = new Set(present);
  return wanted.some((id) => !have.has(id));
}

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

interface CatalogLabel extends LabelRef {
  sourceId: string | null;
}

async function loadCatalog(sql: Sql): Promise<CatalogLabel[]> {
  const rows = await sql`SELECT id, name, parent_id, is_group, source_id FROM labels WHERE deleted_at IS NULL`;
  return rows.map((row) => ({
    id: String(row.id),
    name: text(row.name) ?? "",
    parentId: text(row.parent_id),
    isGroup: row.is_group === true,
    sourceId: text(row.source_id),
  }));
}

/** Agent groups are per workspace. Another workspace's labels must not win the count. */
function catalogFor(catalog: readonly CatalogLabel[], source: SourceRow): LabelRef[] {
  const rows = source.kind === "linear"
    ? catalog.filter((label) => label.sourceId == null || label.sourceId === source.id)
    : catalog;
  return rows.map(({ sourceId: _sourceId, ...label }) => label);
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
  const plans = planLinearSources(env, env.LINEAR_WORKSPACES).map((source) => ({
    id: source.id,
    kind: "linear",
    name: source.name,
    config: source.config,
  }));
  const excluded = githubExcludeRepos(env.GITHUB_EXCLUDE_REPOS);
  const specs = parseGithubSources(env.GITHUB_SOURCES).filter((spec) => spec.repo == null || !githubRepoExcluded(spec.owner, spec.repo, excluded));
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
  await releaseStaleSyncRuns(sql);
  const active = await sql`SELECT id FROM sync_runs
    WHERE finished_at IS NULL AND started_at >= now() - (${String(SYNC_RUN_STALE_MS)} || ' milliseconds')::interval
    LIMIT 1`;
  if (active.length > 0) {
    return { phase: "locked", done: false, paused: true, requests: 0, githubStatus: "unknown", error: null };
  }
  const trigger = options.nightly ? "cron" : options.restart ? "manual" : "continue";
  const runId = await startSyncRun(sql, trigger, options.sourceId ?? "sources");
  let requests = 0;
  let paused = false;
  let done = true;
  let phase = "done";
  let error: string | null = null;
  let githubStatus = "unknown";
  let sawPrimary = false;
  let primaryDone = false;
  const noteError = (sourceId: string, message: string) => {
    const labeled = formatSyncSourceError(sourceId, message);
    error = error ? `${error}; ${labeled}` : labeled;
  };
  try {
  if (linearWorkspacesConfigIgnored(env.LINEAR_WORKSPACES)) {
    console.log(JSON.stringify({ route: "sync", outcome: "ignored", reason: "LINEAR_WORKSPACES" }));
  }
  await ensureSources(sql, env);
  const sources = (await listSources(sql, options.sourceId ?? null)).sort((a, b) => {
    const rank = (source: SourceRow) => (source.kind === "linear" ? (source.id === "linear" ? 0 : 1) : 2);
    const byKind = rank(a) - rank(b);
    if (byKind !== 0) return byKind;
    if (a.last_error && !b.last_error) return -1;
    if (b.last_error && !a.last_error) return 1;
    return 0;
  });
  const catalog = await loadCatalog(sql);
  const known = await loadKnown(sql);
  const agentMap = parseAgentMap(env.GITHUB_AGENT_MAP);
  const excludeRepos = githubExcludeRepos(env.GITHUB_EXCLUDE_REPOS);

  // Nightly/restart used to reset a source only when the request loop reached
  // it. Primary Linear can spend the whole 8-request budget, so extra
  // workspaces never had their backfill cursor rewritten and */15 continuations
  // treated them as already done. Persist the reset for every targeted source
  // before that loop.
  if (options.restart || options.nightly) {
    for (const source of sources) {
      const nextState = resetSyncState(source);
      await sql`UPDATE sources SET sync_state = ${JSON.stringify(nextState)}::jsonb WHERE id = ${source.id}`;
      source.sync_state = nextState;
    }
  }

  for (const source of sources) {
    if (requests >= 8) break;
    const provider = providerFor(source.kind);
    if (!provider) continue;
    let linearKey = env.LINEAR_API_KEY;
    if (source.kind === "linear") {
      linearKey = linearKeyForSource(env, source.id);
      if (!linearKey) {
        if (source.id === "linear") noteError(source.id, "LINEAR_API_KEY is required");
        else if (source.last_error) await sql`UPDATE sources SET last_error = NULL WHERE id = ${source.id}`;
        continue;
      }
    }
    if (source.kind === "github" && !env.GITHUB_TOKEN) {
      githubStatus = "skipped";
      continue;
    }
    if (source.kind === "github" && source.id.startsWith("github:") && source.id.includes("/")) {
      const [owner, ...rest] = source.id.slice("github:".length).split("/");
      if (owner && rest.length > 0 && githubRepoExcluded(owner, rest.join("/"), excludeRepos)) continue;
    }
    let backfill = backfillOf(source);
    if (options.restart || options.nightly) {
      backfill = initialBackfillFor(source);
    }
    if (source.kind === "linear") {
      const record = asRecord(backfill);
      const extras = Array.isArray(record.extras) ? record.extras : [];
      if (record.phase === "issue_extras" && extras.length === 0) {
        const gaps = await historyGapExtras(sql, source.id);
        if (gaps.length > 0) backfill = { ...record, extras: gaps };
      }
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
            credentials: { token: env.GITHUB_TOKEN, apiKey: linearKey },
            catalog: catalogFor(catalog, source),
            agentMap,
            knownTickets: known,
            maxRequests: Math.max(1, 8 - requests),
            excludeRepos,
          })
        : await provider.fetchBackfillPage({
            source,
            cursor: backfill,
            credentials: { token: env.GITHUB_TOKEN, apiKey: linearKey },
            catalog: catalogFor(catalog, source),
            agentMap,
            knownTickets: known,
            maxRequests: Math.max(1, 8 - requests),
            excludeRepos,
          });
    } catch (caught) {
      const raw = publicError(caught);
      const message = /timeout|aborted/i.test(raw) ? `retryable provider timeout: ${raw}` : raw;
      await sql`UPDATE sources SET last_error = ${message}, last_sync_at = now() WHERE id = ${source.id}`;
      noteError(source.id, message);
      continue;
    }
    await applyChangeSet(sql, result.change as ChangeSet);
    const nextState = incremental
      ? asRecord(result.cursor)
      : { ...source.sync_state, backfill: result.cursor };
    await sql`UPDATE sources SET sync_state = ${JSON.stringify(nextState)}::jsonb, last_error = ${result.error ?? null}, last_sync_at = now() WHERE id = ${source.id}`;
    for (const found of result.discovered ?? []) {
      if (excludeRepos.some((repo) => found.id.toLowerCase() === `github:${repo}`.toLowerCase())) continue;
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
    if (result.error) noteError(source.id, result.error);
    if (source.id === "linear") {
      sawPrimary = true;
      primaryDone = result.done && !result.error;
      const legacy = asRecord(nextState.backfill ?? nextState);
      await sql`UPDATE sync_state SET cursor = ${JSON.stringify(legacy.phase ? legacy : INITIAL_CURSOR)}::jsonb, last_error = ${error}, github_status = COALESCE(${githubStatus === "unknown" ? null : githubStatus}, github_status), updated_at = now() WHERE id = 1`;
    }
  }
  if (error) {
    await sql`UPDATE sync_state SET last_error = ${error}, updated_at = now() WHERE id = 1`;
  }
  await runTicketImport(sql, env);
  if (done || (sawPrimary && primaryDone)) await reconcileSlice(env, sql);
  return { phase, done, paused, requests, githubStatus, error };
  } catch (caught) {
    error = publicError(caught);
    console.error("sync failed", error);
    return { phase, done: false, paused: false, requests, githubStatus, error };
  } finally {
    await finishSyncRun(sql, runId, phase, requests, error);
  }
}

export async function runScheduled(controller: ScheduledController, env: Env): Promise<void> {
  try {
    await runDigestCron(controller.cron, env);
  } catch (error) {
    console.error("digest cron failed", publicError(error));
    await alertHumza(env, "cron", `digest cron: ${publicError(error)}`);
  }
  if (controller.cron === NIGHTLY) {
    try {
      const { writeNightlyArchive } = await import("./archive.ts");
      const wrote = await writeNightlyArchive(env);
      if (wrote === "unbound") {
        console.log(JSON.stringify({ route: "archive", outcome: "skipped", reason: "no ARCHIVE R2 binding" }));
      }
      // Backfill attachment bytes into R2 a slice at a time (PRJ-747).
      if (env.ARCHIVE && env.DATABASE_URL) {
        const { migrateAttachmentToR2 } = await import("./attachments.ts");
        const sql = getSql(env.DATABASE_URL);
        const pending = await sql`SELECT id FROM ticket_attachments
          WHERE data IS NOT NULL AND object_key IS NULL ORDER BY created_at LIMIT 20`;
        for (const row of pending) {
          await migrateAttachmentToR2(sql, env.ARCHIVE, String(row.id)).catch(() => false);
        }
        // Purge/comment-delete remove rows in tickets.ts without bucket
        // access; sweep orphaned objects here (PRJ-747).
        const listed = await env.ARCHIVE.list({ prefix: "attachments/", limit: 1000 });
        if (listed.objects.length > 0) {
          const keys = listed.objects.map((object) => object.key);
          const live = await sql.query(
            `SELECT object_key FROM ticket_attachments WHERE object_key = ANY($1::text[])`,
            [keys],
          );
          const liveKeys = new Set(live.map((row) => String(row.object_key)));
          const orphans = keys.filter((key) => !liveKeys.has(key));
          if (orphans.length > 0) await env.ARCHIVE.delete(orphans);
        }
      }
    } catch (error) {
      console.error("archive cron failed", publicError(error));
      await alertHumza(env, "archive", publicError(error));
    }
    if (env.DATABASE_URL) {
      try {
        await runRetention(getSql(env.DATABASE_URL));
      } catch (error) {
        console.error("retention failed", publicError(error));
        await alertHumza(env, "retention", publicError(error));
      }
    }
  }
  try {
    await runInsightCron(controller.cron, env);
  } catch (error) {
    console.error("insight cron failed", publicError(error));
    await alertHumza(env, "cron", `insight cron: ${publicError(error)}`);
  }
  if (!env.DATABASE_URL) return;
  const sql = getSql(env.DATABASE_URL);
  let released = 0;
  try {
    released = await releaseStaleSyncRuns(sql);
  } catch (error) {
    console.error("sync run release failed", publicError(error));
  }
  const nightly = controller.cron === NIGHTLY;
  if (!nightly) {
    const rows = await sql`SELECT cursor FROM sync_state WHERE id = 1`;
    const cursor = asRecord(rows[0]?.cursor);
    const errors = await sql`SELECT 1 FROM sources WHERE last_error IS NOT NULL LIMIT 1`;
    const extraLinear = await sql`SELECT 1 FROM sources
      WHERE kind = 'linear' AND id <> 'linear'
        AND COALESCE(sync_state->'backfill'->>'phase', '') <> 'done'
      LIMIT 1`;
    const unfinishedIncremental = await sql`SELECT 1 FROM sources
      WHERE sync_state->>'after' IS NOT NULL AND sync_state->>'after' <> ''
      LIMIT 1`;
    const present = await sql`SELECT id FROM sources WHERE kind = 'linear'`;
    const wanted = plannedSources(env).filter((source) => source.kind === "linear").map((source) => source.id);
    const missing = linearSourceMissing(wanted, present.map((row) => String(row.id)));
    const should = scheduledShouldSync(
      typeof cursor.phase === "string" ? cursor.phase : null,
      errors.length > 0,
      false,
      missing || released > 0,
      unfinishedIncremental.length > 0,
    );
    if (extraLinear.length === 0 && !should) {
      await reconcileSlice(env, sql);
      await runTicketImport(sql, env);
      await reapplyUnappliedReceipts(sql, env);
      await sweepWebhookRetries(sql).catch((error) => console.error("outbound webhook retry sweep failed", publicError(error)));
      return;
    }
  }
  try {
    const result = await executeSync(env, { nightly });
    if (result.error) await alertHumza(env, "sync", result.error);
  } catch (error) {
    console.error("sync failed", publicError(error));
    await alertHumza(env, "sync", publicError(error));
  }
  await reapplyUnappliedReceipts(sql, env);
  await sweepWebhookRetries(sql).catch((error) => console.error("outbound webhook retry sweep failed", publicError(error)));
}

async function historyGapExtras(sql: Sql, sourceId: string): Promise<SyncExtra[]> {
  const rows = await sql`SELECT i.id FROM issues i
    WHERE i.deleted_at IS NULL
      AND coalesce(i.source_kind, 'linear') = 'linear'
      AND coalesce(i.source_id, 'linear') = ${sourceId}
      AND (
      NOT EXISTS (SELECT 1 FROM issue_events e WHERE e.issue_id = i.id)
      OR (
        i.created_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM issue_events e WHERE e.issue_id = i.id)
        AND i.created_at < (SELECT min(e.occurred_at) FROM issue_events e WHERE e.issue_id = i.id) - interval '1 minute'
      )
    )
    ORDER BY i.created_at DESC NULLS LAST
    LIMIT 20`;
  return rows.map((row) => ({ issueId: String(row.id), kind: "history" as const, after: null }));
}

const RECONCILE_QUERY = `query Reconcile($after: String) {
  issues(first: 50, after: $after, includeArchived: true) {
    pageInfo { hasNextPage endCursor }
    nodes { id updatedAt }
  }
}`;

interface ReconcileWorkspaceResult {
  finished: boolean;
  linearCount: number;
  missing: string[];
  stale: string[];
}

async function reconcileWorkspace(
  sql: Sql,
  sourceId: string,
  apiKey: string,
): Promise<ReconcileWorkspaceResult> {
  await sql`INSERT INTO reconcile_state (id, source_id, after, linear_count, missing_ids, stale_ids, finished)
    VALUES (1, ${sourceId}, NULL, 0, '[]'::jsonb, '[]'::jsonb, false)
    ON CONFLICT (account_id, source_id) DO NOTHING`;
  const stateRows = await sql`SELECT after, linear_count, missing_ids, stale_ids, finished
    FROM reconcile_state WHERE source_id = ${sourceId}`;
  if (stateRows[0]?.finished === true) {
    return {
      finished: true,
      linearCount: Number(stateRows[0]?.linear_count ?? 0),
      missing: asIdList(stateRows[0]?.missing_ids),
      stale: asIdList(stateRows[0]?.stale_ids),
    };
  }
  let after = text(stateRows[0]?.after);
  let linearCount = Number(stateRows[0]?.linear_count ?? 0);
  let missing = asIdList(stateRows[0]?.missing_ids);
  let stale = asIdList(stateRows[0]?.stale_ids);
  let finished = false;
  for (let page = 0; page < 3; page += 1) {
    const response = await fetch(LINEAR_GRAPHQL_URL, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { authorization: linearApiKey(apiKey), "content-type": "application/json" },
      body: JSON.stringify({ query: RECONCILE_QUERY, variables: { after } }),
    });
    if (!response.ok) {
      return { finished: false, linearCount, missing, stale };
    }
    const body = await response.json() as { data?: { issues?: { nodes?: { id?: string; updatedAt?: string }[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } } } };
    const connection = body.data?.issues;
    const nodes = connection?.nodes ?? [];
    const ids = nodes.map((node) => node.id).filter((id): id is string => Boolean(id));
    const archive = ids.length === 0
      ? []
      : await sql.query(
        `SELECT id, updated_at FROM issues WHERE id = ANY($1::text[]) AND coalesce(source_id, 'linear') = $2`,
        [ids, sourceId],
      );
    const diff = diffArchive(
      nodes.filter((node): node is { id: string; updatedAt?: string } => Boolean(node.id)).map((node) => ({ id: node.id, updatedAt: node.updatedAt ?? null })),
      archive.map((row) => ({ id: String(row.id), updatedAt: text(row.updated_at) })),
    );
    missing = [...missing, ...diff.missingIds].slice(0, 20);
    stale = [...stale, ...diff.staleIds].slice(0, 20);
    linearCount += nodes.length;
    const hasNext = connection?.pageInfo?.hasNextPage === true && connection.pageInfo.endCursor;
    after = hasNext ? connection?.pageInfo?.endCursor ?? null : null;
    if (!hasNext) {
      finished = true;
      break;
    }
  }
  await sql`UPDATE reconcile_state SET after = ${after}, linear_count = ${linearCount}, missing_ids = ${JSON.stringify(missing)}::jsonb, stale_ids = ${JSON.stringify(stale)}::jsonb, finished = ${finished}, updated_at = now() WHERE source_id = ${sourceId}`;
  return { finished, linearCount, missing, stale };
}

/** Compare every configured Linear workspace with the archive. Report only. */
export async function reconcileSlice(env: Env, sql: Sql): Promise<void> {
  const targets = planLinearSources(env, env.LINEAR_WORKSPACES).filter((source) => source.apiKey);
  if (targets.length === 0) return;
  try {
    let allFinished = true;
    let linearCount = 0;
    let missing: string[] = [];
    let stale: string[] = [];
    for (const target of targets) {
      const slice = await reconcileWorkspace(sql, target.id, target.apiKey ?? "");
      if (!slice.finished) allFinished = false;
      linearCount += slice.linearCount;
      missing = [...missing, ...slice.missing].slice(0, 20);
      stale = [...stale, ...slice.stale].slice(0, 20);
    }
    if (!allFinished) return;
    const counts = await sql`SELECT count(*)::int AS archive_count FROM issues WHERE deleted_at IS NULL`;
    const archiveCount = Number(counts[0]?.archive_count ?? 0);
    await sql`INSERT INTO reconciliations (linear_count, archive_count, missing_ids, stale_ids, note)
      VALUES (${linearCount}, ${archiveCount}, ${JSON.stringify(missing)}::jsonb, ${JSON.stringify(stale)}::jsonb, 'report only')`;
    await sql`UPDATE reconcile_state SET after = NULL, linear_count = 0, missing_ids = '[]'::jsonb, stale_ids = '[]'::jsonb, finished = false`;
  } catch (error) {
    if (!missingRelation(error)) throw error;
  }
}

function asIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").slice(0, 20);
}

/** Mark unfinished runs that outlived the worker as failed. Rows are kept. */
export async function releaseStaleSyncRuns(sql: Sql, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - SYNC_RUN_STALE_MS).toISOString();
  const rows = await sql`UPDATE sync_runs
    SET finished_at = now(),
        end_phase = COALESCE(end_phase, start_phase),
        error = 'sync run timed out before it finished'
    WHERE finished_at IS NULL AND started_at < ${cutoff}::timestamptz
    RETURNING id`;
  return rows.length;
}

const GITHUB_RECEIPT_TYPE_LIST = GITHUB_RECEIPT_TYPES.join(",");

export const RECEIPT_ATTEMPT_CAP = 5;

/**
 * Re-apply stored webhook deliveries that never committed, for every
 * provider (PRJ-752). Attempts are capped; a receipt that exhausts them
 * stays unapplied with last_error set, surfaces in Sync health, and
 * alerts Humza once.
 */
export async function reapplyUnappliedReceipts(
  sql: Sql,
  env: Env,
  limit = 40,
): Promise<{ applied: number; failed: number; exhausted: number }> {
  let rows;
  try {
    rows = await sql`SELECT id, type, payload, attempt_count FROM webhook_receipts
      WHERE applied = false AND attempt_count < ${RECEIPT_ATTEMPT_CAP}
      ORDER BY received_at ASC
      LIMIT ${limit}`;
  } catch (error) {
    if (!missingRelation(error) && !/attempt_count/.test(String(error))) throw error;
    rows = await sql`SELECT id, type, payload, 0 AS attempt_count FROM webhook_receipts
      WHERE applied = false ORDER BY received_at ASC LIMIT ${limit}`;
  }
  const agentMap = parseAgentMap(env.GITHUB_AGENT_MAP);
  let applied = 0;
  let failed = 0;
  let exhausted = 0;
  for (const row of rows) {
    const id = String(row.id);
    const type = text(row.type) ?? "";
    try {
      const payload = typeof row.payload === "string"
        ? JSON.parse(row.payload) as Record<string, unknown>
        : row.payload as Record<string, unknown>;
      const isGithub = (GITHUB_RECEIPT_TYPES as readonly string[]).includes(type)
        || id.startsWith("github:");
      if (isGithub) {
        await applyChangeSet(sql, githubWebhookChange(type, payload, agentMap));
      } else {
        const prefixed = /^linear:([a-z0-9][a-z0-9-]*):/.exec(id);
        const spec = (prefixed?.[1] ? linearWorkspaceBySlug(prefixed[1], env.LINEAR_WORKSPACES) : null)
          ?? linearWorkspaceFromPayload(payload, env.LINEAR_WORKSPACES)
          ?? PRIMARY_LINEAR_WORKSPACE;
        const labelRows = await sql`SELECT id, name, parent_id, is_group, source_id FROM labels`;
        const catalog = labelRows
          .filter((label) => text(label.source_id) == null || text(label.source_id) === spec.id)
          .map((label) => ({
            id: String(label.id),
            name: text(label.name) ?? "",
            parentId: text(label.parent_id),
            isGroup: label.is_group === true,
          }));
        const parsed = parseWebhook(payload, catalog, spec.slug
          ? { sourceId: spec.id, slug: spec.slug }
          : undefined);
        await applyChangeSet(sql, parsed.change);
      }
      await sql`UPDATE webhook_receipts
        SET applied = true, attempt_count = attempt_count + 1, last_attempt_at = now(), last_error = NULL
        WHERE id = ${id} AND applied = false`.catch(async () => {
        await sql`UPDATE webhook_receipts SET applied = true WHERE id = ${id} AND applied = false`;
      });
      applied += 1;
    } catch (caught) {
      failed += 1;
      const message = publicError(caught);
      console.error("webhook reapply failed", message);
      const attempts = Number(row.attempt_count ?? 0) + 1;
      await sql`UPDATE webhook_receipts
        SET attempt_count = ${attempts}, last_attempt_at = now(), last_error = ${message}
        WHERE id = ${id}`.catch(() => undefined);
      if (attempts >= RECEIPT_ATTEMPT_CAP) {
        exhausted += 1;
        await alertHumza(env, "webhook", `receipt ${id} (${type}) failed ${attempts} times: ${message}`, sql);
      }
    }
  }
  return { applied, failed, exhausted };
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

/**
 * Importer slices: linear-pending GitHub issues and synced Linear issues
 * become native PRJ tickets. Runs after sync and on quarter-hour ticks so
 * the backlog drains without a token; batched statements keep it cheap and
 * the Linear slice reads only synced rows (no extra Linear API load).
 * Failures are logged, never fatal to sync, and one importer failing does
 * not block the other.
 */
async function runTicketImport(sql: Sql, env: Env): Promise<void> {
  let changed = false;
  try {
    const result = await importPending(sql, 100);
    if (result.created > 0 || result.closed > 0) {
      changed = true;
      console.log(JSON.stringify({
        route: "ticket-import",
        created: result.created,
        closed: result.closed,
        remaining: result.remaining,
      }));
    }
  } catch (error) {
    console.error("ticket import failed", publicError(error));
  }
  if (env.LINEAR_IMPORT_DISABLED !== "true") {
    try {
      const result = await importLinear(sql, {
        limit: 100,
        includeClosed: env.LINEAR_IMPORT_INCLUDE_CLOSED === "true",
      });
      if (result.created > 0 || result.closed > 0 || result.cancelled > 0) {
        changed = true;
        console.log(JSON.stringify({
          route: "linear-import",
          created: result.created,
          closed: result.closed,
          cancelled: result.cancelled,
          remaining: result.remaining,
        }));
      }
    } catch (error) {
      console.error("linear import failed", publicError(error));
    }
  }
  if (!changed) {
    try {
      await recomputeNativeBlocked(sql, null);
    } catch (error) {
      console.error("blocked recompute failed", publicError(error));
    }
  }
  // Sync/import can add or remove blocker relations (Linear, GitHub, PRJ
  // imports); notify blocker owners once the graph is current.
  await sweepBlockerPingsSafe(sql);
}

/**
 * Per-account connections (PRJ-770): after the owner sync, every other
 * account with a saved Linear/GitHub connection syncs under its own RLS
 * scope with its own decrypted credential. Owner env secrets are never
 * reused for another account; failures are recorded on the connection row.
 */
export async function runConnectionSyncs(env: Env): Promise<void> {
  if (!env.DATABASE_URL || !env.AUTH_SECRET) return;
  const system = getSystemSql(env.DATABASE_URL);
  const rows = await system`SELECT account_id, provider, config, secret_ciphertext, secret_iv
    FROM account_connections WHERE account_id <> ${OWNER_ACCOUNT}::uuid ORDER BY account_id, provider`;
  const byAccount = new Map<string, typeof rows>();
  for (const row of rows) {
    const account = String(row.account_id);
    byAccount.set(account, [...(byAccount.get(account) ?? []), row]);
  }
  for (const [account, connections] of byAccount) {
    try {
      const override: Env = { ...env, LINEAR_API_KEY: undefined, LINEAR_WORKSPACES: undefined, GITHUB_TOKEN: undefined, GITHUB_SOURCES: undefined, GITHUB_EXCLUDE_REPOS: undefined };
      for (const row of connections) {
        const secret = await decryptCredential(env.AUTH_SECRET, String(row.secret_ciphertext), String(row.secret_iv));
        const config = (row.config ?? {}) as Record<string, unknown>;
        if (row.provider === "linear") override.LINEAR_API_KEY = secret;
        if (row.provider === "github") {
          override.GITHUB_TOKEN = secret;
          if (typeof config.sources === "string" && config.sources.trim()) override.GITHUB_SOURCES = config.sources;
        }
      }
      const result = await withAccount(account, () => executeSync(override));
      await system`UPDATE account_connections SET last_sync_at = now(), last_error = ${result.error}
        WHERE account_id = ${account}::uuid`;
    } catch (error) {
      const message = publicError(error);
      console.error("connection sync failed", account, message);
      await system`UPDATE account_connections SET last_sync_at = now(), last_error = ${message}
        WHERE account_id = ${account}::uuid`.catch(() => undefined);
    }
  }
}

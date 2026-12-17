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

const ALL: ReadFilter = { source: null, scope: null };

function zoneName(zone?: string): string {
  return resolveTimeZone(zone ?? DEFAULT_TIME_ZONE);
}

function weekStartSql(zone?: string): string {
  const name = zoneName(zone);
  return `(date_trunc('week', now() AT TIME ZONE '${name}') AT TIME ZONE '${name}')`;
}

function localTs(column: string, zone?: string): string {
  return `(${column} AT TIME ZONE '${zoneName(zone)}')`;
}

function dayIsNext(previous: string, next: string): boolean {
  const a = Date.parse(`${previous}T00:00:00Z`);
  const b = Date.parse(`${next}T00:00:00Z`);
  return b - a === 86_400_000;
}

const REVIEW_AT_WEEK = `(
  CASE
    WHEN EXISTS (
      SELECT 1 FROM issue_events e
      WHERE e.issue_id = issues.id AND e.event_type = 'state_changed' AND e.occurred_at <= week_end
    ) THEN coalesce((
      SELECT e.payload->'to'->>'name'
      FROM issue_events e
      WHERE e.issue_id = issues.id AND e.event_type = 'state_changed' AND e.occurred_at <= week_end
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT 1
    ), '') ILIKE '%review%'
    WHEN NOT EXISTS (
      SELECT 1 FROM issue_events e WHERE e.issue_id = issues.id AND e.event_type = 'state_changed'
    ) THEN coalesce(issues.state_name, '') ILIKE '%review%'
    ELSE false
  END
)`;

const ISSUE_COLUMNS = `i.id, i.identifier, i.display_id, i.source_kind, i.source_id, i.kind, i.scope_key,
  i.title, i.state_name, i.state_type, i.ticket_type, i.priority, i.estimate, i.agent_key,
  i.project_id, p.name AS project_name, m.name AS milestone_name, u.name AS assignee_name,
  i.created_at, i.completed_at, i.archived_at, i.deleted_at, i.url, i.blocked, i.started_at, i.updated_at, i.picked_up_at,
  i.merged_at, ${draftColumn("i")} AS draft, i.review_state, i.ci_status`;

function issueItem(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    sourceKind: text(row.source_kind) ?? "linear",
    sourceId: text(row.source_id),
    kind: text(row.kind) ?? "issue",
    scopeKey: text(row.scope_key),
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    type: String(row.ticket_type),
    priority: nullableNum(row.priority),
    estimate: nullableNum(row.estimate),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    milestoneName: text(row.milestone_name),
    assigneeName: text(row.assignee_name),
    createdAt: text(row.created_at),
    completedAt: text(row.completed_at),
    archivedAt: text(row.archived_at),
    deletedAt: text(row.deleted_at),
    url: text(row.url),
    blocked: row.blocked === true,
    startedAt: text(row.started_at),
    updatedAt: text(row.updated_at),
    pickedUpAt: text(row.picked_up_at),
    mergedAt: text(row.merged_at),
    draft: typeof row.draft === "boolean" ? row.draft : null,
    reviewState: text(row.review_state),
    ciStatus: text(row.ci_status),
  };
}

const ISSUE_FROM = `FROM issues i
  LEFT JOIN projects p ON p.id = i.project_id
  LEFT JOIN milestones m ON m.id = i.milestone_id
  LEFT JOIN users u ON u.id = i.assignee_id`;

export async function overview(sql: Sql, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL) {
  const zone = scope.timeZone;
  const createdWindow = timeSql("created_at", scope);
  const doneWindow = timeSql("completed_at", scope);
  const who = agentSql("agent_key", scope.agent);
  const where = `${statsSql(filter, "issues")} AND ${who}`;
  const week = weekStartSql(zone);
  const completedDay = `to_char(${localTs("completed_at", zone)}, 'YYYY-MM-DD')`;
  const createdWeek = `to_char(date_trunc('week', ${localTs("created_at", zone)}), 'YYYY-MM-DD')`;
  const doneWeek = `to_char(date_trunc('week', ${localTs("completed_at", zone)}), 'YYYY-MM-DD')`;
  // Independent reads, sent as one round trip.
  const [totalsRows, compareRows, weekRows, dayRows, githubRows, syncRows, pendingRows, linkRows, sourceRows, prRows, noPr, orphanPrs] = await readAll(sql, [
    sql`SELECT
      count(*) FILTER (WHERE ${sql.unsafe(createdWindow)})::int AS created,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)})::int AS completed,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS in_flight,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE archived_at IS NOT NULL AND deleted_at IS NULL)::int AS archived,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled,
      count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted,
      count(*) FILTER (WHERE blocked AND deleted_at IS NULL)::int AS blocked,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL AND coalesce(updated_at, started_at) < now() - interval '7 days')::int AS stale
    FROM issues WHERE ${sql.unsafe(where)}`,
    sql`SELECT
      count(*) FILTER (WHERE created_at >= ${sql.unsafe(week)})::int AS this_created,
      count(*) FILTER (WHERE created_at >= ${sql.unsafe(week)} - interval '7 days' AND created_at < ${sql.unsafe(week)})::int AS last_created,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS this_completed,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} - interval '7 days' AND completed_at < ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS last_completed
    FROM issues WHERE ${sql.unsafe(where)}`,
    sql`SELECT week,
      coalesce(sum(created), 0)::int AS created,
      coalesce(sum(completed), 0)::int AS completed
    FROM (
      SELECT ${sql.unsafe(createdWeek)} AS week, count(*)::int AS created, 0 AS completed
      FROM issues WHERE created_at IS NOT NULL AND ${sql.unsafe(createdWindow)} AND ${sql.unsafe(where)} GROUP BY 1
      UNION ALL
      SELECT ${sql.unsafe(doneWeek)} AS week, 0, count(*)::int
      FROM issues WHERE completed_at IS NOT NULL AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)} AND ${sql.unsafe(where)} GROUP BY 1
    ) points
    GROUP BY week ORDER BY week`,
    sql`SELECT DISTINCT ${sql.unsafe(completedDay)} AS day
    FROM issues WHERE completed_at IS NOT NULL AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)} AND ${sql.unsafe(where)}`,
    sql`SELECT
      (SELECT count(*)::int FROM github_pending_issues WHERE state = 'open') AS pending,
      (SELECT count(*)::int FROM attachments WHERE deleted_at IS NULL AND url ~* 'github\\.com/.+/pull/[0-9]+') AS linked`,
    sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`,
    sql`SELECT count(*)::int AS pending FROM issues
    WHERE deleted_at IS NULL AND COALESCE(kind, 'issue') = 'issue' AND ${sql.unsafe(sourceSql(filter, "issues"))}
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(labels) label WHERE lower(label->>'name') = 'linear-pending')
      AND COALESCE(state_type, '') <> 'completed' AND COALESCE(state_type, '') <> 'canceled'`,
    sql`SELECT count(*)::int AS linked FROM ticket_links
    WHERE suppressed = false AND link_type IN ('closes', 'references', 'implements')`,
    sql`SELECT COALESCE(source_kind, 'linear') AS source_kind, count(*)::int AS count
    FROM issues WHERE ${sql.unsafe(where)} GROUP BY 1 ORDER BY 1`,
    sql`SELECT
      count(*) FILTER (WHERE merged_at IS NOT NULL AND deleted_at IS NULL)::int AS merged,
      count(*) FILTER (WHERE merged_at IS NULL AND deleted_at IS NULL AND COALESCE(state_type, '') <> 'canceled')::int AS open
    FROM issues WHERE COALESCE(kind, 'issue') = 'pull_request' AND ${sql.unsafe(sourceSql(filter, "issues"))}`,
    sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE ${sql.unsafe(statsSql(filter, "i"))} AND i.deleted_at IS NULL AND COALESCE(i.state_type, '') NOT IN ('completed', 'canceled')
      AND NOT EXISTS (
        SELECT 1 FROM ticket_links l
        JOIN issues pr ON pr.id = l.from_ticket
        WHERE l.to_ticket = i.id AND l.suppressed = false AND COALESCE(pr.kind, 'issue') = 'pull_request'
      )
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 12`,
    sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE COALESCE(i.kind, 'issue') = 'pull_request' AND i.deleted_at IS NULL AND ${sql.unsafe(sourceSql(filter, "i"))}
      AND NOT EXISTS (
        SELECT 1 FROM ticket_links l
        WHERE l.suppressed = false AND l.from_ticket = i.id AND l.link_type IN ('closes', 'references', 'implements')
      )
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 12`,
  ]);
  const totals = totalsRows[0] ?? {};
  const compare = compareRows[0] ?? {};
  const today = calendarDay(new Date(), zoneName(zone));
  const bySource = sourceRows.map((row) => ({ sourceKind: text(row.source_kind) ?? "linear", count: num(row.count) }));
  const sync = syncRows[0];
  const cursor = sync?.cursor && typeof sync.cursor === "object" ? (sync.cursor as { phase?: string }) : {};
  return {
    totals: {
      created: num(totals.created),
      completed: num(totals.completed),
      inFlight: num(totals.in_flight),
      inProgress: num(totals.in_progress),
      inReview: num(totals.in_review),
      archived: num(totals.archived),
      canceled: num(totals.canceled),
      deleted: num(totals.deleted),
      blocked: num(totals.blocked),
      stale: num(totals.stale),
    },
    compare: {
      thisCreated: num(compare.this_created),
      lastCreated: num(compare.last_created),
      thisCompleted: num(compare.this_completed),
      lastCompleted: num(compare.last_completed),
    },
    streak: completionStreak(dayRows.map((row) => day(row.day) ?? "").filter(Boolean), today),
    weeks: weekRows.map((row) => ({ week: day(row.week) ?? "", created: num(row.created), completed: num(row.completed) })),
    github: {
      pending: num(pendingRows[0]?.pending) || num(githubRows[0]?.pending),
      linkedPullRequests: num(linkRows[0]?.linked) || num(githubRows[0]?.linked),
      status: text(sync?.github_status) === "ok" || text(sync?.github_status) === "skipped" ? text(sync?.github_status) : "unknown",
    },
    bySource,
    prsMerged: num(prRows[0]?.merged),
    prsOpen: num(prRows[0]?.open),
    ticketsWithoutPr: noPr.map((row) => issueItem(row)),
    prsWithoutTicket: orphanPrs.map((row) => issueItem(row)),
    sync: {
      phase: cursor.phase ?? "teams",
      updatedAt: text(sync?.updated_at),
      lastError: text(sync?.last_error),
    },
    staleAfterMs: STALE_AFTER_MS,
    timeZone: zoneName(zone),
    range: { range: scope.range, from: scope.from, to: scope.to, agent: scope.agent },
  };
}

export async function agents(sql: Sql, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL, identityFilter: { product?: string | null; q?: string | null } = {}) {
  const zone = scope.timeZone;
  const doneWindow = timeSql("completed_at", scope);
  const who = agentSql("agent_key", scope.agent);
  const where = `${statsSql(filter, "issues")} AND ${who}`;
  const week = weekStartSql(zone);
  const key = canonicalAgentSql("agent_key");
  // Independent reads, sent as one round trip.
  const [rows, prStats, sourceRows] = await readAll(sql, [
    sql`SELECT ${sql.unsafe(key)} AS agent_key,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)})::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS this_week,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} - interval '7 days' AND completed_at < ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS last_week,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - picked_up_at)) * 1000)
        FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND picked_up_at IS NOT NULL AND completed_at IS NOT NULL AND ${sql.unsafe(doneWindow)}) AS median_cycle_ms,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - created_at)) * 1000)
        FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND created_at IS NOT NULL AND completed_at IS NOT NULL AND ${sql.unsafe(doneWindow)}) AS median_lead_ms
    FROM issues
    WHERE agent_key IS NOT NULL AND agent_key <> '' AND ${sql.unsafe(where)}
    GROUP BY 1
    ORDER BY done DESC, agent_key`,
    sql`SELECT ${sql.unsafe(key)} AS agent_key,
      count(*)::int AS opened,
      count(*) FILTER (WHERE merged_at IS NOT NULL)::int AS merged
    FROM issues
    WHERE agent_key IS NOT NULL AND agent_key <> '' AND deleted_at IS NULL
      AND COALESCE(kind, 'issue') = 'pull_request' AND ${sql.unsafe(sourceSql(filter, "issues"))}
    GROUP BY 1`,
    sql`SELECT COALESCE(source_kind, 'linear') AS source_kind,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS active
    FROM issues WHERE ${sql.unsafe(where)} GROUP BY 1 ORDER BY 1`,
  ]);
  const prByAgent = new Map(prStats.map((row) => [String(row.agent_key), row]));
  const sourceBreakdown = sourceRows.map((row) => ({
    sourceKind: text(row.source_kind) ?? "linear",
    done: num(row.done),
    active: num(row.active),
  }));
  const allAgents = rows.map((row) => {
    const agentKey = canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key);
    const identity = agentIdentity(agentKey);
    return {
      agentKey,
      product: identity?.product ?? null,
      nickname: identity?.nickname ?? null,
      displayName: identity?.displayName ?? agentKey,
      done: num(row.done),
      inProgress: num(row.in_progress),
      inReview: num(row.in_review),
      wip: num(row.in_progress) + num(row.in_review),
      canceled: num(row.canceled),
      thisWeek: num(row.this_week),
      lastWeek: num(row.last_week),
      medianCycleMs: nullableNum(row.median_cycle_ms),
      medianLeadMs: nullableNum(row.median_lead_ms),
      prsOpened: num(prByAgent.get(String(row.agent_key))?.opened),
      prsMerged: num(prByAgent.get(String(row.agent_key))?.merged),
    };
  });
  const filteredAgents = allAgents.filter(
    (agent) =>
      (!identityFilter.product || agent.product === identityFilter.product) &&
      (!identityFilter.q || agentMatchesSearch(agent.agentKey, identityFilter.q)),
  );
  return {
    agents: filteredAgents,
    groups: groupAgentsByProduct(filteredAgents, (agent) => agent.agentKey).map((group) => ({
      product: group.product,
      agents: group.agents,
    })),
    products: [...new Set(allAgents.map((agent) => agent.product).filter(Boolean))].sort(),
    filters: { product: identityFilter.product ?? null, q: identityFilter.q ?? null },
    bySource: sourceBreakdown,
  };
}

export async function agentProfile(sql: Sql, agentKey: string, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL) {
  const zone = scope.timeZone;
  const doneWindow = timeSql("completed_at", scope);
  const eventWindow = timeSql("e.occurred_at", scope);
  const canonical = canonicalAgentKey(agentKey) ?? agentKey;
  const keySql = canonicalAgentSql("agent_key");
  const keySqlI = canonicalAgentSql("i.agent_key");
  const where = `${statsSql(filter, "issues")} AND ${agentSql("agent_key", scope.agent)}`;
  const heatDay = `to_char(date_trunc('day', ${localTs("e.occurred_at", zone)}), 'YYYY-MM-DD')`;
  const doneWeek = `to_char(date_trunc('week', ${localTs("completed_at", zone)}), 'YYYY-MM-DD')`;
  const summaryRows = await sql`SELECT
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)})::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled
    FROM issues WHERE ${sql.unsafe(keySql)} = ${canonical} AND ${sql.unsafe(where)}`;
  const summary = summaryRows[0] ?? {};
  const heatRows = await sql`SELECT ${sql.unsafe(heatDay)} AS day, count(*)::int AS count
    FROM issue_events e
    JOIN issues i ON i.id = e.issue_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND e.occurred_at >= now() - interval '371 days' AND ${sql.unsafe(eventWindow)} AND ${sql.unsafe(statsSql(filter, "i"))}
    GROUP BY 1 ORDER BY 1`;
  const weekRows = await sql`SELECT ${sql.unsafe(doneWeek)} AS week, count(*)::int AS done
    FROM issues
    WHERE ${sql.unsafe(keySql)} = ${canonical} AND completed_at IS NOT NULL AND deleted_at IS NULL AND ${sql.unsafe(doneWindow)} AND ${sql.unsafe(where)}
    GROUP BY 1 ORDER BY 1`;
  const durationRows = await sql`SELECT
      extract(epoch FROM (completed_at - picked_up_at)) * 1000 AS cycle_ms,
      extract(epoch FROM (completed_at - created_at)) * 1000 AS lead_ms
    FROM issues
    WHERE ${sql.unsafe(keySql)} = ${canonical} AND state_type = 'completed' AND deleted_at IS NULL AND completed_at IS NOT NULL AND ${sql.unsafe(doneWindow)} AND ${sql.unsafe(where)}`;
  const cycles = durationRows.map((row) => nullableNum(row.cycle_ms)).filter((value): value is number => value != null && value >= 0);
  const leads = durationRows.map((row) => nullableNum(row.lead_ms)).filter((value): value is number => value != null && value >= 0);
  const projectRows = await sql`SELECT i.project_id, coalesce(p.name, 'No project') AS project_name,
      count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_review
    FROM issues i LEFT JOIN projects p ON p.id = i.project_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND ${sql.unsafe(statsSql(filter, "i"))}
    GROUP BY i.project_id, p.name
    ORDER BY done DESC`;
  const wip = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND i.state_type = 'started' AND i.deleted_at IS NULL AND ${sql.unsafe(statsSql(filter, "i"))}
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`;
  const recent = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND i.state_type = 'completed' AND i.deleted_at IS NULL AND ${sql.unsafe(statsSql(filter, "i"))}
    ORDER BY i.completed_at DESC NULLS LAST LIMIT 8`;
  const aliasMatch = agentKeysMatching(canonical)
    .map((key) => `e.payload->>'from' = '${key.replaceAll("'", "''")}' OR e.payload->>'to' = '${key.replaceAll("'", "''")}'`)
    .join(" OR ");
  const handoffRows = await sql`SELECT e.occurred_at, e.issue_id, i.identifier, i.title, e.payload
    FROM issue_events e JOIN issues i ON i.id = e.issue_id
    WHERE e.event_type = 'agent_changed'
      AND (${sql.unsafe(aliasMatch || "false")})
    ORDER BY e.occurred_at DESC LIMIT 40`;
  const openedRows = await sql`SELECT
      count(*)::int AS opened,
      count(*) FILTER (WHERE merged_at IS NOT NULL)::int AS merged
    FROM issues
    WHERE ${sql.unsafe(keySql)} = ${canonical} AND deleted_at IS NULL AND COALESCE(kind, 'issue') = 'pull_request'
      AND ${sql.unsafe(sourceSql(filter, "issues"))}`;
  const agentSources = await sql`SELECT COALESCE(source_kind, 'linear') AS source_kind,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS active
    FROM issues WHERE ${sql.unsafe(keySql)} = ${canonical} AND ${sql.unsafe(where)} GROUP BY 1 ORDER BY 1`;
  const prRows = await sql`SELECT a.title, a.url, i.identifier, i.id AS issue_id
    FROM attachments a JOIN issues i ON i.id = a.issue_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND a.deleted_at IS NULL AND a.url ~* 'github\\.com/.+/pull/[0-9]+'
    ORDER BY a.created_at DESC NULLS LAST LIMIT 20`;
  const profileIdentity = agentIdentity(canonical);
  return {
    agentKey: canonical,
    product: profileIdentity?.product ?? null,
    nickname: profileIdentity?.nickname ?? null,
    displayName: profileIdentity?.displayName ?? canonical,
    done: num(summary.done),
    inProgress: num(summary.in_progress),
    inReview: num(summary.in_review),
    wip: num(summary.in_progress) + num(summary.in_review),
    canceled: num(summary.canceled),
    medianCycleMs: median(cycles),
    medianLeadMs: median(leads),
    heatmap: heatRows.map((row) => ({ date: day(row.day) ?? "", count: num(row.count) })),
    throughput: weekRows.map((row) => ({ week: day(row.week) ?? "", done: num(row.done) })),
    cycleBuckets: bucketDurations(cycles),
    leadBuckets: bucketDurations(leads),
    projects: projectRows.map((row) => ({
      projectId: text(row.project_id),
      projectName: text(row.project_name) ?? "No project",
      done: num(row.done),
      inProgress: num(row.in_progress),
      inReview: num(row.in_review),
    })),
    wipItems: wip.map((row) => issueItem(row)),
    recentCompletions: recent.map((row) => issueItem(row)),
    handoffs: handoffRows.map((row) => {
      const payload = row.payload && typeof row.payload === "object" ? (row.payload as { from?: string; to?: string }) : {};
      const from = payload.from ?? null;
      const to = payload.to ?? null;
      return {
        occurredAt: text(row.occurred_at),
        issueId: text(row.issue_id),
        identifier: text(row.identifier),
        title: text(row.title),
        from,
        to,
        direction: to === agentKey ? "in" : "out",
      };
    }),
    pullRequests: prRows.map((row) => ({
      title: text(row.title),
      url: text(row.url),
      identifier: text(row.identifier),
      issueId: text(row.issue_id),
    })),
    prsOpened: num(openedRows[0]?.opened),
    prsMerged: num(openedRows[0]?.merged),
    bySource: agentSources.map((row) => ({
      sourceKind: text(row.source_kind) ?? "linear",
      done: num(row.done),
      active: num(row.active),
    })),
  };
}

export async function projects(sql: Sql, filter: ReadFilter = ALL) {
  // PRJ-618 signals: open/blocked/stale/backlog counts, last activity and
  // top active agents, so the Projects page can hide empty projects and
  // surface the ones needing attention without extra calls.
  const open = `i.deleted_at IS NULL AND i.archived_at IS NULL
    AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')`;
  const rows = await sql`SELECT p.id, p.name, p.slug, p.state, p.progress, p.archived_at, p.target_date,
      count(i.id)::int AS issue_count,
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS completed_count,
      count(i.id) FILTER (WHERE i.state_type = 'started' AND i.deleted_at IS NULL)::int AS started_count,
      count(i.id) FILTER (WHERE ${sql.unsafe(open)})::int AS open_count,
      count(i.id) FILTER (WHERE ${sql.unsafe(open)} AND i.blocked)::int AS blocked_count,
      count(i.id) FILTER (WHERE ${sql.unsafe(open)}
        AND coalesce(i.updated_at, i.created_at) < now() - interval '14 days')::int AS stale_count,
      count(i.id) FILTER (WHERE ${sql.unsafe(open)}
        AND (i.state_type = 'backlog' OR coalesce(i.state_name, '') ILIKE '%postpon%'))::int AS backlog_count,
      max(coalesce(i.updated_at, i.completed_at, i.created_at)) AS last_activity_at,
      ta.top_agents
    FROM projects p
    LEFT JOIN issues i ON i.project_id = p.id AND ${sql.unsafe(statsSql(filter, "i"))}
    LEFT JOIN LATERAL (
      SELECT coalesce(jsonb_agg(jsonb_build_object('agentKey', a.agent_key, 'open', a.open_count)
        ORDER BY a.open_count DESC), '[]'::jsonb) AS top_agents
      FROM (
        SELECT lower(i2.agent_key) AS agent_key, count(*)::int AS open_count
        FROM issues i2
        WHERE i2.project_id = p.id AND i2.agent_key IS NOT NULL AND i2.agent_key <> ''
          AND i2.deleted_at IS NULL AND i2.archived_at IS NULL
          AND coalesce(i2.state_type, '') NOT IN ('completed', 'canceled')
          AND ${sql.unsafe(statsSql(filter, "i2"))}
        GROUP BY 1 ORDER BY open_count DESC LIMIT 3
      ) a
    ) ta ON true
    WHERE ${sql.unsafe(sourceSql(filter, "p"))}
    GROUP BY p.id, ta.top_agents
    ORDER BY p.name`;
  const now = new Date();
  return {
    projects: rows.map((row) => {
      const signals = {
        issueCount: num(row.issue_count),
        openCount: num(row.open_count),
        blockedCount: num(row.blocked_count),
        staleCount: num(row.stale_count),
        lastActivityAt: text(row.last_activity_at),
      };
      const reasons = projectAttentionReasons(signals, now);
      return {
        id: String(row.id),
        name: text(row.name),
        slug: text(row.slug),
        state: text(row.state),
        progress: nullableNum(row.progress),
        archivedAt: text(row.archived_at),
        targetDate: text(row.target_date),
        issueCount: signals.issueCount,
        completedCount: num(row.completed_count),
        startedCount: num(row.started_count),
        openCount: signals.openCount,
        inProgressCount: num(row.started_count),
        blockedCount: signals.blockedCount,
        staleCount: signals.staleCount,
        backlogCount: num(row.backlog_count),
        lastActivityAt: signals.lastActivityAt,
        topAgents: Array.isArray(row.top_agents)
          ? row.top_agents
              .map((entry) => {
                const record = (entry ?? {}) as Record<string, unknown>;
                return { agentKey: canonicalAgentKey(text(record.agentKey)), open: num(record.open) };
              })
              .filter((entry) => entry.agentKey)
          : [],
        needsAttention: reasons.length > 0,
        attentionReasons: reasons,
      };
    }),
  };
}

export async function projectDetail(sql: Sql, id: string, filter: ReadFilter = ALL) {
  const rows = await sql`SELECT id, name, description, state, progress, archived_at, target_date, url FROM projects WHERE id = ${id} OR slug = ${id} LIMIT 1`;
  const project = rows[0];
  if (!project) return null;
  const projectId = String(project.id);
  const milestones = await sql`SELECT m.id, m.name, m.target_date,
      count(i.id)::int AS issue_count,
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS completed_count
    FROM milestones m
    LEFT JOIN issues i ON i.milestone_id = m.id AND ${sql.unsafe(statsSql(filter, "i"))}
    WHERE m.project_id = ${projectId}
    GROUP BY m.id
    ORDER BY m.sort_order NULLS LAST, m.name`;
  const states = await sql`SELECT coalesce(state_name, 'Unknown') AS state_name, coalesce(state_type, 'unknown') AS state_type, count(*)::int AS count
    FROM issues WHERE project_id = ${projectId} AND deleted_at IS NULL AND ${sql.unsafe(statsSql(filter, "issues"))}
    GROUP BY 1, 2 ORDER BY count DESC`;
  const burn = await sql`SELECT week,
      count(*) FILTER (WHERE created_at <= week_end)::int AS scope,
      count(*) FILTER (WHERE completed_at IS NOT NULL AND completed_at <= week_end AND deleted_at IS NULL)::int AS completed
    FROM issues
    CROSS JOIN (
      SELECT date_trunc('week', gs) AS week_start,
             date_trunc('week', gs) + interval '7 days' AS week_end,
             to_char(date_trunc('week', gs), 'YYYY-MM-DD') AS week
      FROM generate_series(now() - interval '16 weeks', now(), interval '1 week') AS gs
    ) weeks
    WHERE project_id = ${projectId} AND ${sql.unsafe(statsSql(filter, "issues"))}
    GROUP BY week, week_start
    ORDER BY week_start`;
  const people = await sql`SELECT coalesce(agent_key, 'unassigned') AS agent_key,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS in_progress
    FROM issues WHERE project_id = ${projectId} AND ${sql.unsafe(statsSql(filter, "issues"))}
    GROUP BY 1 ORDER BY done DESC`;
  const remainingRows = await sql`SELECT
      count(*) FILTER (WHERE state_type NOT IN ('completed', 'canceled') AND deleted_at IS NULL)::int AS remaining,
      count(*) FILTER (WHERE completed_at >= now() - interval '28 days' AND deleted_at IS NULL)::int AS recent_done
    FROM issues WHERE project_id = ${projectId} AND ${sql.unsafe(statsSql(filter, "issues"))}`;
  const remaining = remainingRows[0] ?? {};
  const blocked = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.project_id = ${projectId} AND i.blocked AND i.deleted_at IS NULL AND ${sql.unsafe(statsSql(filter, "i"))}
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`;
  const commitRows = await sql`SELECT to_char(date_trunc('week', d.day), 'YYYY-MM-DD') AS week, sum(d.commits)::int AS commits
    FROM repo_commit_days d
    JOIN repo_project_map m ON m.repo = d.repo
    WHERE m.project_id = ${projectId}
    GROUP BY 1
    ORDER BY 1`;
  const commits = commitRows.map((row) => ({ week: day(row.week) ?? "", commits: num(row.commits) }));
  const updates = await sql`SELECT id, body, health, created_at, url FROM project_updates
    WHERE project_id = ${projectId} AND deleted_at IS NULL
    ORDER BY created_at DESC NULLS LAST LIMIT 40`;
  const docs = await sql`SELECT id, title, updated_at, url FROM documents
    WHERE project_id = ${projectId} AND deleted_at IS NULL
    ORDER BY updated_at DESC NULLS LAST LIMIT 40`;
  const finishedMilestones = await sql`SELECT m.id, m.name, max(i.completed_at) AS completed_at
    FROM milestones m
    JOIN issues i ON i.milestone_id = m.id AND i.deleted_at IS NULL AND ${sql.unsafe(statsSql(filter, "i"))}
    WHERE m.project_id = ${projectId}
    GROUP BY m.id
    HAVING count(*) > 0
      AND count(*) FILTER (WHERE i.state_type = 'completed' AND i.completed_at IS NOT NULL) = count(*)`;
  const finishedIssues = await sql`SELECT i.id, coalesce(i.display_id, i.identifier) AS identifier, i.title, i.completed_at
    FROM issues i
    WHERE i.project_id = ${projectId} AND i.deleted_at IS NULL AND i.completed_at IS NOT NULL
      AND ${sql.unsafe(statsSql(filter, "i"))}
    ORDER BY i.completed_at DESC
    LIMIT 40`;
  const activity = [
    ...updates.map((row) => ({
      kind: "update" as const,
      id: String(row.id),
      at: text(row.created_at),
      health: text(row.health),
      body: text(row.body),
      title: null as string | null,
      url: text(row.url),
      identifier: null as string | null,
    })),
    ...docs.map((row) => ({
      kind: "document" as const,
      id: String(row.id),
      at: text(row.updated_at),
      health: null as string | null,
      body: null as string | null,
      title: text(row.title),
      url: text(row.url),
      identifier: null as string | null,
    })),
    ...finishedMilestones.map((row) => ({
      kind: "milestone" as const,
      id: String(row.id),
      at: text(row.completed_at),
      health: null as string | null,
      body: null as string | null,
      title: text(row.name),
      url: null as string | null,
      identifier: null as string | null,
    })),
    ...finishedIssues.map((row) => ({
      kind: "issue" as const,
      id: String(row.id),
      at: text(row.completed_at),
      health: null as string | null,
      body: null as string | null,
      title: text(row.title),
      url: null as string | null,
      identifier: text(row.identifier),
    })),
  ].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, 40);
  return {
    id: projectId,
    name: text(project.name),
    description: text(project.description),
    state: text(project.state),
    progress: nullableNum(project.progress),
    archivedAt: text(project.archived_at),
    targetDate: text(project.target_date),
    url: text(project.url),
    milestones: milestones.map((row) => ({
      id: String(row.id),
      name: text(row.name),
      targetDate: text(row.target_date),
      issueCount: num(row.issue_count),
      completedCount: num(row.completed_count),
    })),
    status: states.map((row) => ({ stateName: text(row.state_name), stateType: text(row.state_type), count: num(row.count) })),
    burnup: burn.map((row) => ({ week: day(row.week) ?? "", scope: num(row.scope), completed: num(row.completed) })),
    contributors: people.map((row) => ({
      agentKey: String(row.agent_key),
      done: num(row.done),
      inProgress: num(row.in_progress),
    })),
    eta: projectEta(num(remaining.remaining), num(remaining.recent_done), new Date()),
    blocked: blocked.map((row) => issueItem(row)),
    commits,
    activity,
  };
}

function briefIssue(row: Record<string, unknown>) {
  const priority = nullableNum(row.priority);
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    key: text(row.display_id) ?? text(row.identifier) ?? String(row.id),
    sourceKind: text(row.source_kind) ?? "linear",
    kind: text(row.kind) ?? "issue",
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    priority,
    priorityLabel: priorityLabel(priority),
    agentKey: canonicalAgentKey(text(row.agent_key)) ?? text(row.agent_key),
    blocked: row.blocked === true,
    dueDate: text(row.due_date),
    milestoneName: text(row.milestone_name),
    url: text(row.url),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    startedAt: text(row.started_at),
    completedAt: text(row.completed_at),
  };
}

function briefInsightIssue(row: Record<string, unknown>, projectName: string | null): InsightIssue {
  const labels = Array.isArray(row.labels)
    ? row.labels
        .map((label) =>
          label && typeof label === "object" ? text((label as { name?: unknown }).name) : text(label),
        )
        .filter((name): name is string => Boolean(name))
    : [];
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    priority: nullableNum(row.priority),
    estimate: nullableNum(row.estimate),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    projectId: text(row.project_id),
    projectName,
    milestoneId: text(row.milestone_id),
    milestoneName: text(row.milestone_name),
    cycleId: text(row.cycle_id),
    labels,
    blocked: row.blocked === true,
    createdAt: text(row.created_at),
    startedAt: text(row.started_at),
    pickedUpAt: text(row.picked_up_at),
    completedAt: text(row.completed_at),
    canceledAt: text(row.canceled_at),
    archivedAt: text(row.archived_at),
    deletedAt: text(row.deleted_at),
    updatedAt: text(row.updated_at),
    url: text(row.url),
    parentId: text(row.parent_id),
  };
}

function truncated(value: unknown, max: number): string | null {
  const valueText = text(value);
  if (!valueText) return null;
  return valueText.length > max ? `${valueText.slice(0, max - 3)}...` : valueText;
}

/**
 * Compact, structured project brief for agents (`GET /api/projects/:id/brief`).
 * It reuses the same project health and blocker logic as the dashboard, never
 * calls Workers AI on the default path, and caps every list so the payload
 * stays under the ~100 KB budget.
 */
export async function projectBrief(
  sql: Sql,
  id: string,
  filter: ReadFilter = ALL,
  options: { includeNarrative?: boolean } = {},
  now = new Date(),
) {
  const projects = await sql`SELECT id, name, slug, description, state, progress, start_date, target_date,
      archived_at, updated_at, url
    FROM projects
    WHERE id = ${id} OR slug = ${id} OR lower(name) = lower(${id})
    LIMIT 1`;
  const project = projects[0];
  if (!project) return null;
  const projectId = String(project.id);
  const projectName = text(project.name);
  const DAY_MS = 86_400_000;
  // Stable within a London day so identical data produces an identical ETag.
  const stableNow = new Date(`${calendarDay(now, DEFAULT_TIME_ZONE)}T00:00:00.000Z`);
  const nowMs = stableNow.getTime();

  const narrativeQuery = options.includeNarrative
    ? sql`SELECT body, model, created_at FROM ai_cache
        WHERE kind = 'project' AND subject_id = ${projectId} AND expires_at > now()
        ORDER BY created_at DESC NULLS LAST LIMIT 1`
    : Promise.resolve([] as Record<string, unknown>[]);

  const [issueRows, updateRows, docRows, commentRows, linkRows, pullRows, narrativeRows, blockers] =
    await Promise.all([
      sql`SELECT i.id, i.identifier, i.display_id, i.source_kind, i.kind, i.title, i.state_name, i.state_type,
            i.priority, i.estimate, i.agent_key, i.project_id, i.milestone_id, m.name AS milestone_name,
            i.cycle_id, i.blocked, i.created_at, i.started_at, i.picked_up_at, i.completed_at, i.canceled_at,
            i.archived_at, i.deleted_at, i.updated_at, i.url, i.parent_id, i.due_date, i.labels
         FROM issues i
         LEFT JOIN milestones m ON m.id = i.milestone_id
         WHERE i.project_id = ${projectId} AND ${sql.unsafe(statsSql(filter, "i"))}
         ORDER BY i.created_at ASC NULLS LAST, i.id ASC`,
      sql`SELECT id, body, health, url, created_at FROM project_updates
         WHERE project_id = ${projectId} AND deleted_at IS NULL
         ORDER BY created_at DESC NULLS LAST LIMIT 8`,
      sql`SELECT id, title, url, updated_at FROM documents
         WHERE project_id = ${projectId} AND deleted_at IS NULL
         ORDER BY updated_at DESC NULLS LAST LIMIT 12`,
      sql`SELECT c.id, c.body, c.user_name, c.author_agent, c.created_at, i.id AS issue_id,
            coalesce(i.display_id, i.identifier) AS issue_key, i.title AS issue_title
         FROM comments c
         JOIN issues i ON i.id = c.issue_id
         WHERE i.project_id = ${projectId} AND c.deleted_at IS NULL
           AND ${sql.unsafe(statsSql(filter, "i"))}
         ORDER BY c.created_at DESC NULLS LAST LIMIT 10`,
      sql`SELECT a.id, a.title, a.url, a.created_at,
            coalesce(i.display_id, i.identifier) AS issue_key, i.title AS issue_title
         FROM attachments a
         JOIN issues i ON i.id = a.issue_id
         WHERE i.project_id = ${projectId} AND a.deleted_at IS NULL AND a.url IS NOT NULL
           AND ${sql.unsafe(statsSql(filter, "i"))}
         ORDER BY a.created_at DESC NULLS LAST LIMIT 10`,
      sql`SELECT i.id, i.display_id, i.identifier, i.title, i.state_name, i.state_type, i.draft,
            i.agent_key, i.ci_status, i.review_state, i.scope_key, i.url, i.created_at, i.updated_at,
            i.additions, i.deletions
         FROM issues i
         WHERE coalesce(i.kind, 'issue') = 'pull_request' AND i.deleted_at IS NULL
           AND i.merged_at IS NULL AND coalesce(i.state_type, '') <> 'canceled'
           AND ${sql.unsafe(sourceSql(filter, "i"))}
           AND (
             i.project_id = ${projectId}
             OR EXISTS (
               SELECT 1 FROM ticket_links l
               JOIN issues linked ON linked.id = CASE WHEN l.from_ticket = i.id THEN l.to_ticket ELSE l.from_ticket END
               WHERE l.suppressed = false
                 AND (l.from_ticket = i.id OR l.to_ticket = i.id)
                 AND linked.project_id = ${projectId} AND linked.deleted_at IS NULL
             )
           )
         ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`,
      narrativeQuery,
      blockersReport(sql, { agent: null, project: projectId }, stableNow),
    ]);

  const rows = issueRows.map((row) => ({
    item: briefIssue(row),
    insight: briefInsightIssue(row, projectName),
  }));
  const projectInput: InsightProject = {
    id: projectId,
    name: projectName,
    state: text(project.state),
    startDate: text(project.start_date),
    targetDate: text(project.target_date),
    archivedAt: text(project.archived_at),
    updatedAt: text(project.updated_at),
    url: text(project.url),
  };
  const updateSummaries = updateRows.map((row) => ({
    projectId,
    health: text(row.health),
    createdAt: text(row.created_at),
  }));
  const health = projectHealth(projectInput, rows.map((row) => row.insight), updateSummaries, stableNow);

  const isReview = (issue: InsightIssue) => /review/i.test(issue.stateName ?? "");
  const touchedAt = (issue: InsightIssue) =>
    Math.max(
      issue.updatedAt ? Date.parse(issue.updatedAt) || 0 : 0,
      issue.startedAt ? Date.parse(issue.startedAt) || 0 : 0,
    );
  const live = rows.filter((row) => !row.insight.deletedAt);
  const openRows = live.filter(
    (row) => row.insight.stateType !== "completed" && row.insight.stateType !== "canceled",
  );
  const startedRows = openRows.filter((row) => row.insight.stateType === "started");
  const inProgressRows = startedRows.filter((row) => !isReview(row.insight));
  const inReviewRows = startedRows.filter((row) => isReview(row.insight));
  const staleRows = inProgressRows.filter((row) => {
    const touched = touchedAt(row.insight);
    return touched > 0 && nowMs - touched > 7 * DAY_MS;
  });
  const completedRows = live.filter((row) => row.insight.stateType === "completed");
  const completedInWindow = (days: number) =>
    completedRows.filter((row) => {
      const at = row.insight.completedAt ? Date.parse(row.insight.completedAt) : NaN;
      return Number.isFinite(at) && at >= nowMs - days * DAY_MS;
    });
  const completedLast7 = completedInWindow(7).length;
  const completedLast28 = completedInWindow(28).length;
  const today = stableNow.toISOString().slice(0, 10);

  const workKey = (row: (typeof rows)[number]) => ({
    identifier: row.item.key,
    title: row.item.title,
    priority: row.item.priority,
    dueDate: row.item.dueDate,
    createdAt: row.item.createdAt,
    blocked: row.item.blocked,
  });
  const nextRows = openRows
    .filter((row) => !row.insight.archivedAt)
    .slice()
    .sort((a, b) => compareBriefWork(workKey(a), workKey(b)))
    .slice(0, 12);
  const staleWipRows = staleRows
    .filter((row) => !row.insight.archivedAt)
    .slice()
    .sort((a, b) => touchedAt(a.insight) - touchedAt(b.insight))
    .slice(0, 12);
  const recentlyCompletedRows = completedInWindow(28)
    .slice()
    .sort((a, b) => (b.insight.completedAt ?? "").localeCompare(a.insight.completedAt ?? ""))
    .slice(0, 10);

  const agentMap = new Map<
    string,
    { agent: string; open: number; inProgress: number; inReview: number; blocked: number; done: number }
  >();
  for (const row of live) {
    const agent = row.item.agentKey ?? "unassigned";
    const current =
      agentMap.get(agent) ?? { agent, open: 0, inProgress: 0, inReview: 0, blocked: 0, done: 0 };
    if (row.insight.stateType === "completed") {
      current.done += 1;
    } else if (row.insight.stateType !== "canceled") {
      current.open += 1;
      if (row.insight.stateType === "started") {
        if (isReview(row.insight)) current.inReview += 1;
        else current.inProgress += 1;
      }
      if (row.item.blocked) current.blocked += 1;
    }
    agentMap.set(agent, current);
  }
  const activeAgents = [...agentMap.values()]
    .filter((entry) => entry.open > 0 || entry.done > 0)
    .sort(
      (a, b) =>
        b.open - a.open ||
        b.inProgress - a.inProgress ||
        b.done - a.done ||
        a.agent.localeCompare(b.agent),
    )
    .slice(0, 8);

  const roots = blockers.paths.roots.slice(0, 10).map((root) => ({
    identifier: root.ticket.identifier,
    title: root.ticket.title,
    url: root.ticket.url,
    stateName: root.ticket.status.name,
    stateType: root.ticket.status.type,
    agent: root.ticket.agent,
    unblocks: root.unblocks,
  }));
  const waiting = blockers.paths.waiting.slice(0, 10).map((row) => ({
    identifier: row.ticket.identifier,
    title: row.ticket.title,
    url: row.ticket.url,
    stateName: row.ticket.status.name,
    stateType: row.ticket.status.type,
    agent: row.ticket.agent,
    roots: row.paths.map((path) => path.root).filter((value): value is string => Boolean(value)),
  }));

  const pullItems = pullRows.map((row) => {
    const ciStatus = text(row.ci_status);
    return {
      id: String(row.id),
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      key: text(row.display_id) ?? text(row.identifier) ?? String(row.id),
      title: text(row.title),
      stateName: text(row.state_name),
      stateType: text(row.state_type),
      draft: row.draft === true,
      agentKey: canonicalAgentKey(text(row.agent_key)) ?? text(row.agent_key),
      ciStatus,
      ci: briefCiState(ciStatus),
      reviewState: text(row.review_state),
      repo: text(row.scope_key),
      url: text(row.url),
      createdAt: text(row.created_at),
      updatedAt: text(row.updated_at),
      additions: nullableNum(row.additions),
      deletions: nullableNum(row.deletions),
    };
  });
  const pullCounts = {
    open: pullItems.length,
    draft: pullItems.filter((pull) => pull.draft).length,
    ready: pullItems.filter((pull) => !pull.draft && pull.ci === "green").length,
    failing: pullItems.filter((pull) => pull.ci === "failing").length,
    pending: pullItems.filter((pull) => pull.ci === "pending").length,
    unknown: pullItems.filter((pull) => pull.ci === "unknown").length,
  };

  const updates = updateRows.map((row) => ({
    id: String(row.id),
    health: text(row.health),
    body: truncated(row.body, 600),
    url: text(row.url),
    createdAt: text(row.created_at),
  }));
  const documents = docRows.map((row) => ({
    id: String(row.id),
    title: text(row.title),
    url: text(row.url),
    updatedAt: text(row.updated_at),
  }));
  const links = linkRows.map((row) => ({
    id: String(row.id),
    title: text(row.title),
    url: text(row.url),
    issueKey: text(row.issue_key),
    issueTitle: text(row.issue_title),
    createdAt: text(row.created_at),
  }));
  const recentComments = commentRows.map((row) => ({
    id: String(row.id),
    issueId: text(row.issue_id),
    issueKey: text(row.issue_key),
    issueTitle: text(row.issue_title),
    author: text(row.author_agent) ?? text(row.user_name),
    body: truncated(row.body, 400),
    createdAt: text(row.created_at),
  }));

  const eta = projectEta(openRows.length, completedLast28, stableNow);
  const suggestedNextActions = suggestProjectNextActions({
    open: openRows.length,
    blocked: openRows.filter((row) => row.item.blocked).length,
    stale: staleWipRows.map((row) => ({
      identifier: row.item.key,
      title: row.item.title,
      priority: row.item.priority,
    })),
    roots,
    failingPulls: pullItems
      .filter((pull) => pull.ci === "failing")
      .map((pull) => ({ key: pull.key, title: pull.title })),
    readyPulls: pullCounts.ready,
    next: nextRows.map((row) => ({
      identifier: row.item.key,
      title: row.item.title,
      priority: row.item.priority,
      blocked: row.item.blocked,
    })),
  });
  const narrativeRow = narrativeRows[0] as Record<string, unknown> | undefined;

  return {
    lastSyncAt: blockers.lastSyncAt,
    filters: { source: filter.source, scope: filter.scope },
    project: {
      id: projectId,
      name: projectName,
      slug: text(project.slug),
      description: text(project.description),
      state: text(project.state),
      progress: nullableNum(project.progress),
      startDate: text(project.start_date),
      targetDate: text(project.target_date),
      archivedAt: text(project.archived_at),
      updatedAt: text(project.updated_at),
      url: text(project.url),
    },
    health,
    eta,
    counts: {
      total: live.length,
      open: openRows.length,
      inProgress: inProgressRows.length,
      inReview: inReviewRows.length,
      blocked: openRows.filter((row) => row.item.blocked).length,
      stale: health.stale,
      overdue: openRows.filter((row) => row.item.dueDate != null && row.item.dueDate < today).length,
      done: completedRows.length,
      completedLast7,
      completedLast28,
    },
    next: nextRows.map((row) => row.item),
    blockers: {
      totals: blockers.totals,
      roots,
      waiting,
      totalRoots: blockers.paths.roots.length,
      totalWaiting: blockers.paths.waiting.length,
    },
    staleWip: staleWipRows.map((row) => row.item),
    activeAgents,
    recentlyCompleted: recentlyCompletedRows.map((row) => row.item),
    pulls: {
      counts: pullCounts,
      items: pullItems,
    },
    links,
    documents,
    updates,
    recentComments,
    suggestedNextActions,
    ...(options.includeNarrative
      ? {
          narrative: narrativeRow
            ? {
                text: text(narrativeRow.body),
                model: text(narrativeRow.model),
                generatedAt: text(narrativeRow.created_at),
              }
            : null,
        }
      : {}),
  };
}

export async function flow(sql: Sql, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL) {
  const zone = scope.timeZone;
  const name = zoneName(zone);
  const who = agentSql("agent_key", scope.agent);
  const createdWindow = timeSql("created_at", scope);
  const doneWindow = timeSql("completed_at", scope);
  const seriesStart = scope.from ?? null;
  const seriesEnd = scope.to ?? null;
  const openStarted = `started_at IS NOT NULL AND started_at <= week_end AND (completed_at IS NULL OR completed_at > week_end) AND (canceled_at IS NULL OR canceled_at > week_end) AND deleted_at IS NULL`;
  const createdWeek = `to_char(date_trunc('week', ${localTs("created_at", zone)}), 'YYYY-MM-DD')`;
  const doneWeek = `to_char(date_trunc('week', ${localTs("completed_at", zone)}), 'YYYY-MM-DD')`;
  const cfd = await sql`SELECT week,
      count(*) FILTER (WHERE created_at <= week_end AND (started_at IS NULL OR started_at > week_end) AND (completed_at IS NULL OR completed_at > week_end) AND (canceled_at IS NULL OR canceled_at > week_end) AND deleted_at IS NULL)::int AS backlog,
      count(*) FILTER (WHERE ${sql.unsafe(openStarted)} AND NOT ${sql.unsafe(REVIEW_AT_WEEK)})::int AS started,
      count(*) FILTER (WHERE ${sql.unsafe(openStarted)} AND ${sql.unsafe(REVIEW_AT_WEEK)})::int AS review,
      count(*) FILTER (WHERE completed_at IS NOT NULL AND completed_at <= week_end AND deleted_at IS NULL)::int AS completed,
      count(*) FILTER (WHERE canceled_at IS NOT NULL AND canceled_at <= week_end AND (completed_at IS NULL OR completed_at > week_end) AND deleted_at IS NULL)::int AS canceled
    FROM issues
    CROSS JOIN (
      SELECT (date_trunc('week', gs AT TIME ZONE ${name}) + interval '7 days') AT TIME ZONE ${name} AS week_end,
             to_char(date_trunc('week', gs AT TIME ZONE ${name}), 'YYYY-MM-DD') AS week
      FROM generate_series(coalesce(${seriesStart}::timestamptz, now() - interval '16 weeks'), coalesce(${seriesEnd}::timestamptz, now()), interval '1 week') AS gs
    ) weeks
    WHERE ${sql.unsafe(statsSql(filter, "issues"))} AND ${sql.unsafe(who)}
    GROUP BY week, week_end
    ORDER BY week_end`;
  const throughput = await sql`SELECT week, coalesce(sum(created), 0)::int AS created, coalesce(sum(completed), 0)::int AS completed
    FROM (
      SELECT ${sql.unsafe(createdWeek)} AS week, count(*)::int AS created, 0 AS completed
      FROM issues WHERE created_at >= coalesce(${seriesStart}::timestamptz, now() - interval '16 weeks')
        AND (${seriesEnd}::timestamptz IS NULL OR created_at < ${seriesEnd}::timestamptz)
        AND ${sql.unsafe(who)} AND ${sql.unsafe(createdWindow)} AND ${sql.unsafe(statsSql(filter, "issues"))} GROUP BY 1
      UNION ALL
      SELECT ${sql.unsafe(doneWeek)}, 0, count(*)::int
      FROM issues WHERE completed_at >= coalesce(${seriesStart}::timestamptz, now() - interval '16 weeks') AND deleted_at IS NULL
        AND (${seriesEnd}::timestamptz IS NULL OR completed_at < ${seriesEnd}::timestamptz)
        AND ${sql.unsafe(who)} AND ${sql.unsafe(doneWindow)} AND ${sql.unsafe(statsSql(filter, "issues"))} GROUP BY 1
    ) points GROUP BY week ORDER BY week`;
  const ages = await sql`SELECT
      count(*) FILTER (WHERE age < interval '7 days')::int AS under_week,
      count(*) FILTER (WHERE age >= interval '7 days' AND age < interval '30 days')::int AS under_month,
      count(*) FILTER (WHERE age >= interval '30 days' AND age < interval '90 days')::int AS under_quarter,
      count(*) FILTER (WHERE age >= interval '90 days')::int AS older
    FROM (
      SELECT now() - created_at AS age FROM issues
      WHERE deleted_at IS NULL AND state_type IN ('backlog', 'unstarted', 'triage') AND created_at IS NOT NULL
        AND ${sql.unsafe(statsSql(filter, "issues"))} AND ${sql.unsafe(who)}
    ) ages`;
  const age = ages[0] ?? {};
  const stale = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.deleted_at IS NULL AND i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%'
      AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days'
      AND ${sql.unsafe(statsSql(filter, "i"))}
      AND ${sql.unsafe(agentSql("i.agent_key", scope.agent))}
    ORDER BY coalesce(i.updated_at, i.started_at) ASC LIMIT 25`;
  const blocked = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.deleted_at IS NULL AND i.blocked
      AND ${sql.unsafe(statsSql(filter, "i"))}
      AND ${sql.unsafe(agentSql("i.agent_key", scope.agent))}
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 25`;
  const wip = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)},
      extract(epoch FROM (now() - coalesce(i.started_at, i.picked_up_at))) * 1000 AS age_ms,
      (coalesce(i.state_name, '') ILIKE '%review%') AS in_review
    ${sql.unsafe(ISSUE_FROM)}
    WHERE i.deleted_at IS NULL AND i.state_type = 'started'
      AND coalesce(i.started_at, i.picked_up_at) IS NOT NULL
      AND ${sql.unsafe(statsSql(filter, "i"))}
      AND ${sql.unsafe(agentSql("i.agent_key", scope.agent))}
    ORDER BY age_ms DESC LIMIT 80`;
  return {
    cfd: cfd.map((row) => ({
      week: day(row.week) ?? "",
      backlog: num(row.backlog),
      started: num(row.started),
      review: num(row.review),
      completed: num(row.completed),
      canceled: num(row.canceled),
    })),
    throughput: throughput.map((row) => ({ week: day(row.week) ?? "", created: num(row.created), completed: num(row.completed) })),
    backlogAge: [
      { label: "< 1 week", count: num(age.under_week) },
      { label: "1–4 weeks", count: num(age.under_month) },
      { label: "1–3 months", count: num(age.under_quarter) },
      { label: "> 3 months", count: num(age.older) },
    ],
    stale: stale.map((row) => issueItem(row)),
    blocked: blocked.map((row) => issueItem(row)),
    wip: wip.map((row) => ({
      ...issueItem(row),
      ageMs: num(row.age_ms),
      stale: row.in_review !== true && num(row.age_ms) >= STALE_AFTER_MS,
    })),
    note: "Cumulative flow uses created, started, completed, and canceled timestamps. Review bands follow state-change history in the selected timezone, and fall back to the current state name only when an issue has no state events.",
    timeZone: name,
  };
}

export async function activity(sql: Sql, before: string | null, limit: number, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL) {
  const eventWindow = timeSql("e.occurred_at", scope);
  const who = agentSql("i.agent_key", scope.agent);
  const rows = await sql`SELECT e.id, e.event_type, e.occurred_at, e.actor_name, e.source, e.payload, i.id AS issue_id, i.identifier, i.title, i.agent_key
      FROM issue_events e LEFT JOIN issues i ON i.id = e.issue_id
      WHERE (${before}::timestamptz IS NULL OR e.occurred_at < ${before}::timestamptz)
        AND ${sql.unsafe(eventWindow)}
        AND ${sql.unsafe(who)}
        AND (${filter.source}::text IS NULL OR COALESCE(i.source_kind, e.source_kind, 'linear') = ${filter.source})
        AND (${filter.scope}::text IS NULL OR i.scope_key = ${filter.scope} OR i.team_id = ${filter.scope})
      ORDER BY e.occurred_at DESC, e.id DESC LIMIT ${limit}`;
  return {
    events: rows.map((row) => ({
      id: String(row.id),
      eventType: text(row.event_type),
      occurredAt: text(row.occurred_at),
      actorName: text(row.actor_name),
      source: text(row.source),
      payload: row.payload ?? {},
      issueId: text(row.issue_id),
      identifier: text(row.identifier),
      title: text(row.title),
      agentKey: text(row.agent_key),
    })),
  };
}

export async function patterns(sql: Sql, scope: ResolvedScope = resolveScope({}), filter: ReadFilter = ALL) {
  const name = zoneName(scope.timeZone);
  const eventWindow = timeSql("e.occurred_at", scope);
  const who = agentSql("i.agent_key", scope.agent);
  const source = filter.source;
  const team = filter.scope;
  const hours = await sql`SELECT extract(hour FROM e.occurred_at AT TIME ZONE ${name})::int AS hour, count(*)::int AS count
    FROM issue_events e
    LEFT JOIN issues i ON i.id = e.issue_id
    WHERE ${sql.unsafe(eventWindow)} AND ${sql.unsafe(who)}
      AND (${source}::text IS NULL OR COALESCE(i.source_kind, e.source_kind, 'linear') = ${source})
      AND (${team}::text IS NULL OR i.scope_key = ${team} OR i.team_id = ${team})
    GROUP BY 1 ORDER BY 1`;
  const days = await sql`SELECT extract(dow FROM e.occurred_at AT TIME ZONE ${name})::int AS dow, count(*)::int AS count
    FROM issue_events e
    LEFT JOIN issues i ON i.id = e.issue_id
    WHERE ${sql.unsafe(eventWindow)} AND ${sql.unsafe(who)}
      AND (${source}::text IS NULL OR COALESCE(i.source_kind, e.source_kind, 'linear') = ${source})
      AND (${team}::text IS NULL OR i.scope_key = ${team} OR i.team_id = ${team})
    GROUP BY 1 ORDER BY 1`;
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  for (const row of hours) {
    const slot = byHour[num(row.hour)];
    if (slot) slot.count = num(row.count);
  }
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const byDow = names.map((label, dow) => ({ dow, label, count: 0 }));
  for (const row of days) {
    const slot = byDow[num(row.dow)];
    if (slot) slot.count = num(row.count);
  }
  return { byHour, byDow, timeZone: name };
}

export interface IssueQuery {
  q?: string;
  agent?: string;
  notAgent?: string;
  project?: string;
  notProject?: string;
  milestone?: string;
  notMilestone?: string;
  state?: string;
  notState?: string;
  label?: string;
  notLabel?: string;
  type?: string;
  priority?: string;
  notPriority?: string;
  estimate?: string;
  notEstimate?: string;
  team?: string;
  notTeam?: string;
  assignee?: string;
  notAssignee?: string;
  cycle?: string;
  notCycle?: string;
  hasPr?: string;
  archived?: string;
  deleted?: string;
  from?: string;
  to?: string;
  range?: string;
  tz?: string;
  blocked?: string;
  stale?: string;
  sort?: string;
  dir?: string;
  page?: string;
  /** Preferred page size. `limit` is the older name. Capped at 100. */
  pageSize?: string;
  limit?: string;
  source?: string;
  scope?: string;
  kind?: string;
  noagent?: string;
  nopickup?: string;
  unknownagent?: string;
  noproject?: string;
  updatedSince?: string;
  updatedBefore?: string;
}

export async function issueList(sql: Sql, query: IssueQuery, fieldset?: ParsedFieldset) {
  const filter = issueFilterSql(query);
  const limit = issuePageSize(query);
  const offset = (filter.page - 1) * limit;
  const listSql = `SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} ${filter.whereSql} ${filter.orderSql} LIMIT ${limit} OFFSET ${offset}`;
  const countSql = `SELECT count(*)::int AS total FROM issues i ${filter.whereSql}`;
  const [rows, counts] = await Promise.all([sql.query(listSql, filter.params), sql.query(countSql, filter.params)]);
  return {
    page: filter.page,
    pageSize: limit,
    total: num(counts[0]?.total),
    ...fieldsetEcho(fieldset),
    ...(query.updatedSince ? { updatedSince: query.updatedSince } : {}),
    ...(query.updatedBefore ? { updatedBefore: query.updatedBefore } : {}),
    issues: applyFieldset(rows.map((row) => issueItem(row)), fieldset),
  };
}

export async function issueDetail(sql: Sql, id: string) {
  const rows = await sql.query(
    `SELECT ${ISSUE_COLUMNS}, i.description, i.estimate, i.picked_up_at, i.canceled_at, i.labels, i.raw,
            i.additions, i.deletions, i.merged_by, i.due_date, i.issue_type, i.parent_id, t.name AS team_name,
            n.number AS native_number, n.creator_agent, n.creator_login, n.auth_via, n.status AS native_status,
            n.origin, n.origin_repo, n.origin_number, n.origin_url, n.origin_id, n.origin_identifier,
            n.labels AS native_labels, n.watchers AS native_watchers
     ${ISSUE_FROM}
     LEFT JOIN teams t ON t.id = i.team_id
     LEFT JOIN native_tickets n ON n.issue_id = i.id
     WHERE i.id = $1 OR i.identifier = $1 OR i.display_id = $1
     ORDER BY CASE WHEN i.id = $1 THEN 0 WHEN i.display_id = $1 THEN 1 ELSE 2 END,
              CASE WHEN coalesce(i.source_id, 'linear') = 'linear' THEN 0 ELSE 1 END,
              i.id
     LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const issueId = String(row.id);
  const events = await sql`SELECT id, event_type, occurred_at, actor_name, source, payload
    FROM issue_events WHERE issue_id = ${issueId} ORDER BY occurred_at ASC, id ASC`;
  const comments = await sql`SELECT id, body, user_name, author_agent, author_login, created_at, deleted_at FROM comments WHERE issue_id = ${issueId} ORDER BY created_at ASC`;
  const attachments = await sql`SELECT id, title, url, source_type, created_at, deleted_at FROM attachments WHERE issue_id = ${issueId} ORDER BY created_at ASC`;
  // Uploaded files (PRJ-631) sit beside link attachments in the UI.
  const files = await attachmentsForIssue(sql, issueId).catch(() => []);
  const relationRows = await sql`SELECT r.id, r.issue_id, r.related_issue_id, r.type, r.direction,
      o.identifier, o.display_id, o.title
    FROM issue_relations r
    LEFT JOIN issues o ON o.id = CASE WHEN r.issue_id = ${issueId} THEN r.related_issue_id ELSE r.issue_id END
    WHERE r.issue_id = ${issueId} OR r.related_issue_id = ${issueId}
    ORDER BY r.type, r.id`;
  const linkRows = await sql.query(`SELECT l.link_type, l.detected_by, l.confidence, l.from_ticket, l.to_ticket,
      o.id, o.display_id, o.identifier, o.title, o.kind, o.state_name, o.state_type, o.merged_at, o.url, o.source_kind, ${draftColumn("o")} AS draft, o.ci_status
    FROM ticket_links l
    JOIN issues o ON o.id = CASE WHEN l.from_ticket = $1 THEN l.to_ticket ELSE l.from_ticket END
    WHERE l.suppressed = false AND (l.from_ticket = $1 OR l.to_ticket = $1) AND o.id <> $1
    ORDER BY l.created_at DESC`, [issueId]);
  const links = linkRows.map((link) => ({
    linkType: text(link.link_type) ?? "references",
    detectedBy: text(link.detected_by),
    confidence: nullableNum(link.confidence),
    direction: text(link.from_ticket) === issueId ? "outgoing" : "incoming",
    id: String(link.id),
    displayId: text(link.display_id),
    identifier: text(link.identifier),
    title: text(link.title),
    kind: text(link.kind) ?? "issue",
    stateName: text(link.state_name),
    stateType: text(link.state_type),
    mergedAt: text(link.merged_at),
    url: text(link.url),
    sourceKind: text(link.source_kind),
    draft: typeof link.draft === "boolean" ? link.draft : null,
    ciStatus: text(link.ci_status),
  }));
  const familyRows = row.native_number == null ? [] : await sql.query(
    `SELECT id, identifier, display_id, title, state_name, parent_id FROM issues
     WHERE (parent_id = $1 AND deleted_at IS NULL) OR id = $2
     ORDER BY identifier ASC`,
    [issueId, text(row.parent_id)],
  );
  const familyRef = (familyRow: Record<string, unknown>) => ({
    id: String(familyRow.id),
    key: text(familyRow.display_id) ?? text(familyRow.identifier) ?? String(familyRow.id),
    title: text(familyRow.title),
    stateName: text(familyRow.state_name),
  });
  const family = {
    parent: familyRows.filter((familyRow) => String(familyRow.id) === text(row.parent_id)).map(familyRef)[0] ?? null,
    children: familyRows
      .filter((familyRow) => text(familyRow.parent_id) === issueId && String(familyRow.id) !== issueId)
      .map(familyRef),
  };
  const linkedPrs = links.filter((link) => link.kind === "pull_request");
  const prStatus = linkedPrs.some((link) => link.mergedAt) ? "PR merged" : linkedPrs.some((link) => !link.mergedAt && link.stateType !== "canceled") ? "has open PR" : null;
  return {
    ...issueItem(row),
    raw: row.raw ?? {},
    additions: nullableNum(row.additions),
    deletions: nullableNum(row.deletions),
    mergedBy: text(row.merged_by),
    dueDate: text(row.due_date),
    issueType: text(row.issue_type),
    parentId: text(row.parent_id),
    links,
    prStatus,
    description: text(row.description),
    estimate: nullableNum(row.estimate),
    pickedUpAt: text(row.picked_up_at),
    canceledAt: text(row.canceled_at),
    teamName: text(row.team_name),
    native: row.native_number == null ? null : {
      key: `PRJ-${num(row.native_number)}`,
      number: num(row.native_number),
      creatorAgent: text(row.creator_agent),
      creatorLogin: text(row.creator_login),
      authVia: text(row.auth_via),
      status: text(row.native_status),
      origin: text(row.origin),
      originRepo: text(row.origin_repo),
      originNumber: nullableNum(row.origin_number),
      originUrl: text(row.origin_url),
      originId: text(row.origin_id),
      originIdentifier: text(row.origin_identifier),
      labels: Array.isArray(row.native_labels) ? row.native_labels.map(String) : [],
      watchers: Array.isArray(row.native_watchers) ? row.native_watchers.map(String) : [],
      parent: family.parent,
      children: family.children,
    },
    labels: Array.isArray(row.labels) ? row.labels : [],
    events: events.map((event) => ({
      id: String(event.id),
      eventType: text(event.event_type) ?? "updated",
      occurredAt: text(event.occurred_at) ?? "",
      actorName: text(event.actor_name),
      source: text(event.source) ?? "",
      payload: event.payload ?? {},
    })),
    comments: comments.map((comment) => ({
      id: String(comment.id),
      body: text(comment.body),
      userName: text(comment.user_name),
      authorAgent: text(comment.author_agent),
      authorLogin: text(comment.author_login),
      createdAt: text(comment.created_at),
      deletedAt: text(comment.deleted_at),
      attachments: files.filter((file) => file.commentId === String(comment.id)),
    })),
    attachments: [
      ...attachments.map((attachment) => ({
        id: String(attachment.id),
        title: text(attachment.title),
        url: text(attachment.url),
        sourceType: text(attachment.source_type),
        createdAt: text(attachment.created_at),
        deletedAt: text(attachment.deleted_at),
        pullRequest: isPullRequestUrl(text(attachment.url)),
        file: null,
      })),
      ...files.map((file) => ({
        id: file.id,
        title: file.filename,
        url: file.url,
        sourceType: "projects-file",
        createdAt: file.createdAt,
        deletedAt: null,
        pullRequest: false,
        file,
      })),
    ],
    relations: relationRows.map((row) => {
      const viewed = relationFromSide(issueId, {
        issueId: String(row.issue_id),
        relatedIssueId: text(row.related_issue_id),
        type: text(row.type) ?? "related",
        direction: text(row.direction) ?? "outgoing",
      });
      return {
        id: String(row.id),
        type: text(row.type) ?? "related",
        role: viewed.role,
        otherId: viewed.otherId,
        otherIdentifier: text(row.display_id) ?? text(row.identifier),
        otherTitle: text(row.title),
      };
    }),
  };
}

export async function issueCsv(sql: Sql, query: IssueQuery): Promise<string> {
  const filter = issueFilterSql(query);
  const rows = await sql.query(
    `SELECT i.identifier, i.display_id, i.title, i.state_name, i.agent_key, p.name AS project_name,
            m.name AS milestone_name, i.priority, i.estimate, i.created_at, i.picked_up_at,
            i.completed_at, i.archived_at, i.url, i.ticket_type
     ${ISSUE_FROM} ${filter.whereSql} ${filter.orderSql}`,
    filter.params,
  );
  return issuesToCsv(rows.map((row) => ({
    identifier: text(row.display_id) ?? text(row.identifier) ?? "",
    title: text(row.title) ?? "",
    state: text(row.state_name) ?? "",
    agent: canonicalAgentKey(text(row.agent_key)) ?? text(row.agent_key) ?? "",
    project: text(row.project_name) ?? "",
    milestone: text(row.milestone_name) ?? "",
    priority: priorityLabel(nullableNum(row.priority)),
    estimate: row.estimate == null || row.estimate === "" ? "" : String(row.estimate),
    created: text(row.created_at) ?? "",
    pickedUp: text(row.picked_up_at) ?? "",
    completed: text(row.completed_at) ?? "",
    archived: text(row.archived_at) ?? "",
    url: text(row.url) ?? "",
    type: String(row.ticket_type),
  })));
}

export async function issueExport(sql: Sql, id: string) {
  const detail = await issueDetail(sql, id);
  if (!detail) return null;
  const { raw: _raw, ...rest } = detail;
  return rest;
}

export async function meta(sql: Sql, _filter: ReadFilter = ALL, include?: string | null) {
  const parsed = parseMetaInclude(include);
  if (!parsed.ok) return { error: parsed.error };
  const want = new Set<MetaSection>(parsed.sections);
  // PRJ-614: only query/return requested sections; no include = all (compat).
  // One round trip (readAll): the scoped client otherwise sends each
  // Promise.all query as its own HTTP transaction (batch 6 meta latency).
  const none = sql`SELECT NULL AS none WHERE false`;
  const [agentRows, projectRows, milestoneRows, stateRows, labelRows, teamRows, assigneeRows, cycleRows, estimateRows, sourceRows, scopeRows] = await readAll(sql, [
    (want.has("agents") || want.has("identities")) ? sql`SELECT DISTINCT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key FROM issues WHERE agent_key IS NOT NULL AND agent_key <> '' ORDER BY 1` : none,
    want.has("projects") ? sql`SELECT id, name FROM projects ORDER BY name` : none,
    want.has("milestones") ? sql`SELECT id, name, project_id FROM milestones ORDER BY name` : none,
    want.has("states") ? sql`SELECT DISTINCT state_name, state_type FROM issues WHERE state_name IS NOT NULL ORDER BY 1` : none,
    want.has("labels") ? sql`SELECT id, name FROM labels WHERE is_group = false AND deleted_at IS NULL ORDER BY name` : none,
    want.has("teams") ? sql`SELECT id, key, name FROM teams ORDER BY key NULLS LAST, name` : none,
    want.has("assignees") ? sql`SELECT id, coalesce(display_name, name) AS name FROM users ORDER BY 2` : none,
    want.has("cycles") ? sql`SELECT id, name, number FROM cycles ORDER BY ends_at DESC NULLS LAST, number DESC NULLS LAST` : none,
    want.has("estimates") ? sql`SELECT DISTINCT estimate FROM issues WHERE estimate IS NOT NULL ORDER BY 1` : none,
    want.has("sources") ? sql`SELECT id, kind, name FROM sources ORDER BY kind, name` : none,
    want.has("scopes") ? sql`SELECT id, COALESCE(name, key, id) AS label, COALESCE(source_kind, 'linear') AS source_kind FROM teams ORDER BY name` : none,
  ]);
  const metaAgents = [...new Set(agentRows.map((row) => canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key)))].sort();
  const out: Record<string, unknown> = { include: parsed.sections };
  if (want.has("agents")) out.agents = metaAgents;
  if (want.has("identities")) {
    out.agentIdentities = metaAgents.map((key) => agentIdentity(key)).filter(Boolean);
    out.agentProducts = [...new Set(metaAgents.map((key) => agentIdentity(key)?.product).filter(Boolean))].sort();
    out.agentGroups = groupAgentsByProduct(metaAgents, (key) => key).map((group) => ({
      product: group.product,
      agents: group.agents.map((key) => agentIdentity(key)).filter(Boolean),
    }));
  }
  if (want.has("projects")) out.projects = projectRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("milestones")) out.milestones = milestoneRows.map((row) => ({ id: String(row.id), name: text(row.name), projectId: text(row.project_id) }));
  if (want.has("states")) out.states = stateRows.map((row) => ({ name: text(row.state_name), type: text(row.state_type) }));
  if (want.has("labels")) out.labels = labelRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("teams")) out.teams = teamRows.map((row) => ({ id: String(row.id), key: text(row.key), name: text(row.name) }));
  if (want.has("assignees")) out.assignees = assigneeRows.map((row) => ({ id: String(row.id), name: text(row.name) }));
  if (want.has("cycles")) out.cycles = cycleRows.map((row) => ({ id: String(row.id), name: text(row.name), number: nullableNum(row.number) }));
  if (want.has("estimates")) out.estimates = estimateRows.map((row) => num(row.estimate));
  if (want.has("sources")) out.sources = sourceRows.map((row) => ({ id: String(row.id), kind: text(row.kind), name: text(row.name) }));
  if (want.has("scopes")) out.scopes = scopeRows.map((row) => ({ id: String(row.id), label: text(row.label) ?? String(row.id), sourceKind: text(row.source_kind) ?? "linear" }));
  return out;
}

// PRJ-613: full-text readiness is a schema fact; check once per isolate
// (re-check after 10 min so a fresh migration is picked up without restart).
let searchReadyCache: { ready: boolean; at: number } | null = null;
export function resetSearchReadyCacheForTest(): void { searchReadyCache = null; }
async function searchVectorReady(sql: Sql): Promise<boolean> {
  if (searchReadyCache && Date.now() - searchReadyCache.at < 10 * 60 * 1000) return searchReadyCache.ready;
  const rows = await sql`SELECT count(*)::int AS ready FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'search_vector'
      AND table_name IN ('issues', 'comments', 'documents')`;
  const ready = num(rows[0]?.ready) === 3;
  searchReadyCache = { ready, at: Date.now() };
  return ready;
}

export async function search(sql: Sql, q: string) {
  const classified = classifySearch(q);
  if (classified.mode === "empty") {
    return { mode: classified.mode, issues: [], projects: [], agents: [], comments: [], documents: [] };
  }
  const mode = classified.mode === "fulltext" && (await searchVectorReady(sql)) ? "fulltext" : "prefix";
  const term = likePattern(classified.text);
  const identityMatches = AGENT_IDENTITIES.filter((identity) => agentMatchesSearch(identity.key, classified.text)).map((identity) => identity.key);
  // PRJ-612/613: section queries are independent — run concurrently.
  const [projectsFound, agentsFound, issues, commentsFound, documentsFound] = await Promise.all([
    sql`SELECT id, name FROM projects WHERE name ILIKE ${term} ESCAPE '\' ORDER BY name LIMIT 5`,
    sql`SELECT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key, count(*)::int AS done FROM issues
      WHERE agent_key IS NOT NULL AND (agent_key ILIKE ${term} ESCAPE '\' OR ${sql.unsafe(canonicalAgentSql("agent_key"))} IN (${sql.unsafe(identityMatches.map((key) => `'${key}'`).join(", ") || "''")}))
      GROUP BY 1 ORDER BY done DESC LIMIT 5`,
    mode === "fulltext"
      ? sql`SELECT id, identifier, display_id, title, agent_key,
          ts_headline('english', coalesce(title, '') || ' ' || coalesce(description, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM issues
        WHERE search_vector @@ websearch_to_tsquery('english', ${classified.text})
          OR identifier ILIKE ${term} ESCAPE '\'
          OR coalesce(display_id, '') ILIKE ${term} ESCAPE '\'
          OR title ILIKE ${term} ESCAPE '\'
        ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST, updated_at DESC NULLS LAST
        LIMIT 12`
      : sql`SELECT id, identifier, display_id, title, agent_key, left(coalesce(title, identifier, ''), 160) AS snippet FROM issues
        WHERE identifier ILIKE ${term} ESCAPE '\' OR coalesce(display_id, '') ILIKE ${term} ESCAPE '\' OR title ILIKE ${term} ESCAPE '\' OR coalesce(description, '') ILIKE ${term} ESCAPE '\'
        ORDER BY updated_at DESC NULLS LAST LIMIT 12`,
    mode === "fulltext"
      ? sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title,
          ts_headline('english', coalesce(c.body, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM comments c INNER JOIN issues i ON i.id = c.issue_id
        WHERE c.deleted_at IS NULL AND c.search_vector @@ websearch_to_tsquery('english', ${classified.text})
        ORDER BY ts_rank(c.search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
        LIMIT 8`
      : sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title, left(coalesce(c.body, ''), 160) AS snippet
        FROM comments c INNER JOIN issues i ON i.id = c.issue_id
        WHERE c.deleted_at IS NULL AND coalesce(c.body, '') ILIKE ${term} ESCAPE '\'
        ORDER BY c.created_at DESC NULLS LAST LIMIT 8`,
    mode === "fulltext"
      ? sql`SELECT id, title, project_id,
          ts_headline('english', coalesce(title, '') || ' ' || coalesce(content, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
        FROM documents
        WHERE deleted_at IS NULL AND search_vector @@ websearch_to_tsquery('english', ${classified.text})
        ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
        LIMIT 8`
      : sql`SELECT id, title, project_id, left(coalesce(title, ''), 160) AS snippet FROM documents
        WHERE deleted_at IS NULL AND (coalesce(title, '') ILIKE ${term} ESCAPE '\' OR coalesce(content, '') ILIKE ${term} ESCAPE '\')
        ORDER BY updated_at DESC NULLS LAST LIMIT 8`,
  ]);
  return {
    mode,
    issues: issues.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      title: text(row.title),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      snippet: text(row.snippet),
    })),
    projects: projectsFound.map((row) => ({ id: String(row.id), name: text(row.name) })),
    agents: agentsFound.map((row) => {
      const agentKey = canonicalAgentKey(text(row.agent_key));
      const identity = agentIdentity(agentKey);
      return {
        agentKey,
        product: identity?.product ?? null,
        nickname: identity?.nickname ?? null,
        displayName: identity?.displayName ?? agentKey,
        done: num(row.done),
      };
    }),
    comments: commentsFound.map((row) => ({
      id: String(row.id),
      body: text(row.body),
      issueId: String(row.issue_id),
      issueIdentifier: text(row.identifier),
      issueTitle: text(row.title),
      snippet: text(row.snippet),
    })),
    documents: documentsFound.map((row) => ({
      id: String(row.id),
      title: text(row.title),
      projectId: text(row.project_id),
      snippet: text(row.snippet),
    })),
  };
}

export async function documentDetail(sql: Sql, id: string) {
  const rows = await sql`SELECT d.id, d.title, d.content, d.project_id, d.url, d.updated_at, p.name AS project_name
    FROM documents d LEFT JOIN projects p ON p.id = d.project_id
    WHERE d.id = ${id} AND d.deleted_at IS NULL LIMIT 1`;
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row.id),
    title: text(row.title),
    content: text(row.content),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    url: text(row.url),
    updatedAt: text(row.updated_at),
  };
}

export async function yearRecap(sql: Sql, year: number, zone = "Europe/London") {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const safeYear = Number.isFinite(year) && year >= 2000 && year <= currentYear + 1 ? year : currentYear;
  const start = `${safeYear}-01-01T00:00:00Z`;
  const end =
    safeYear === currentYear
      ? now.toISOString()
      : `${safeYear + 1}-01-01T00:00:00Z`;
  const localDay = `to_char(${localTs("completed_at", zone)}, 'YYYY-MM-DD')`;
  const localHour = `extract(hour from ${localTs("completed_at", zone)})::int`;

  const totals = await sql`SELECT count(*)::int AS shipped
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL`;

  const topAgents = await sql`SELECT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL AND agent_key IS NOT NULL AND agent_key <> ''
    GROUP BY 1 ORDER BY done DESC LIMIT 3`;

  const busiest = await sql`SELECT ${sql.unsafe(localDay)} AS day, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY done DESC LIMIT 1`;

  const favoriteHour = await sql`SELECT ${sql.unsafe(localHour)} AS hour, count(*)::int AS done
    FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY done DESC LIMIT 1`;

  const topProject = await sql`SELECT p.id, p.name, count(*)::int AS done
    FROM issues i
    LEFT JOIN projects p ON p.id = i.project_id
    WHERE i.completed_at >= ${start}::timestamptz AND i.completed_at < ${end}::timestamptz AND i.deleted_at IS NULL
    GROUP BY p.id, p.name ORDER BY done DESC LIMIT 1`;

  const streakRows = await sql`SELECT ${sql.unsafe(localDay)} AS day FROM issues
    WHERE completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz AND deleted_at IS NULL
    GROUP BY 1 ORDER BY 1`;

  const sortedDays = streakRows.map((row) => String(row.day)).sort();
  let longestStreak = 0;
  let run = 0;
  let previous: string | null = null;
  for (const day of sortedDays) {
    if (previous && dayIsNext(previous, day)) run += 1;
    else run = 1;
    longestStreak = Math.max(longestStreak, run);
    previous = day;
  }

  return {
    year: safeYear,
    shipped: num(totals[0]?.shipped),
    topAgents: topAgents.map((row) => ({
      agentKey: text(row.agent_key),
      done: num(row.done),
    })),
    busiestDay: busiest[0] ? { day: String(busiest[0].day), done: num(busiest[0].done) } : null,
    favoriteHour: favoriteHour[0] ? { hour: num(favoriteHour[0].hour), done: num(favoriteHour[0].done) } : null,
    biggestProject: topProject[0]
      ? { id: text(topProject[0].id), name: text(topProject[0].name), done: num(topProject[0].done) }
      : null,
    longestStreakDays: longestStreak,
  };
}

function bindWhere(parts: string[], params: unknown[], clause: string, value: unknown): void {
  params.push(value);
  parts.push(clause.replace("?", `$${params.length}`));
}

export async function pullDashboard(
  sql: Sql,
  query: { repo?: string; agent?: string; state?: string; source?: string; scope?: string; bucket?: string; checklist?: string },
  fieldset?: ParsedFieldset,
) {
  const bucket = query.bucket || null;
  if (bucket && !REVIEW_BUCKETS.some((entry) => entry.value === bucket)) {
    return { error: `bucket must be one of ${REVIEW_BUCKETS.map((entry) => entry.value).join(", ")}` };
  }
  const withChecklist = query.checklist === "1" || query.checklist === "true";
  const filter = readFilter(query);
  const where = ["COALESCE(i.kind, 'issue') = 'pull_request'", "i.deleted_at IS NULL"];
  const params: unknown[] = [];
  if (query.repo) bindWhere(where, params, "i.scope_key = ?", query.repo);
  if (query.agent) bindWhere(where, params, "i.agent_key = ?", query.agent);
  if (query.state === "merged") where.push("i.merged_at IS NOT NULL");
  else if (query.state === "open") where.push("i.merged_at IS NULL AND COALESCE(i.state_type, '') <> 'canceled'");
  else if (query.state === "closed") where.push("COALESCE(i.state_type, '') = 'canceled' AND i.merged_at IS NULL");
  if (filter.source) bindWhere(where, params, "COALESCE(i.source_kind, 'github') = ?", filter.source);
  if (filter.scope) {
    params.push(filter.scope);
    const slot = `$${params.length}`;
    where.push(`(i.scope_key = ${slot} OR i.team_id = ${slot})`);
  }
  const whereSql = where.join(" AND ");
  const [rows, weeks, sizes, medians] = await Promise.all([
    sql.query(
      `SELECT i.id, i.display_id, i.identifier, i.title, i.state_name, i.state_type, ${draftColumn("i")} AS draft, i.agent_key,
              i.project_id, p.name AS project_name, i.created_at, i.updated_at, i.merged_at, i.additions, i.deletions,
              i.ci_status, i.scope_key, i.url, i.review_state, g.head_branch, g.author,
              lt.display_id AS linked_ticket_key, lt.title AS linked_ticket_title
       FROM issues i
       LEFT JOIN projects p ON p.id = i.project_id
       LEFT JOIN github_pull_requests g ON g.issue_id = i.id
       LEFT JOIN LATERAL (
         SELECT o.display_id, o.title
         FROM ticket_links l
         JOIN issues o ON o.id = CASE WHEN l.from_ticket = i.id THEN l.to_ticket ELSE l.from_ticket END
         WHERE l.suppressed = false AND (l.from_ticket = i.id OR l.to_ticket = i.id)
           AND o.id <> i.id AND COALESCE(o.kind, 'issue') <> 'pull_request'
         ORDER BY l.created_at DESC
         LIMIT 1
       ) lt ON true
       WHERE ${whereSql}
       ORDER BY COALESCE(i.merged_at, i.updated_at) DESC NULLS LAST
       LIMIT 200`,
      params,
    ),
    sql.query(
      `SELECT week, sum(opened)::int AS opened, sum(merged)::int AS merged FROM (
         SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, count(*)::int AS opened, 0 AS merged
         FROM issues i WHERE created_at >= now() - interval '16 weeks' AND ${whereSql} GROUP BY 1
         UNION ALL
         SELECT to_char(date_trunc('week', merged_at), 'YYYY-MM-DD'), 0, count(*)::int
         FROM issues i WHERE merged_at >= now() - interval '16 weeks' AND ${whereSql} GROUP BY 1
       ) points GROUP BY week ORDER BY week`,
      params,
    ),
    sql.query(
      `SELECT
         count(*) FILTER (WHERE COALESCE(additions, 0) + COALESCE(deletions, 0) < 50)::int AS small,
         count(*) FILTER (WHERE COALESCE(additions, 0) + COALESCE(deletions, 0) >= 50 AND COALESCE(additions, 0) + COALESCE(deletions, 0) < 300)::int AS medium,
         count(*) FILTER (WHERE COALESCE(additions, 0) + COALESCE(deletions, 0) >= 300)::int AS large
       FROM issues i WHERE ${whereSql}`,
      params,
    ),
    sql.query(
      `SELECT EXTRACT(EPOCH FROM (merged_at - created_at)) * 1000 AS ms
       FROM issues i WHERE merged_at IS NOT NULL AND created_at IS NOT NULL AND ${whereSql}`,
      params,
    ),
  ]);
  const size = sizes[0] ?? {};
  const allPulls = rows.map((row) => ({
      id: String(row.id),
      displayId: text(row.display_id),
      identifier: text(row.identifier),
      title: text(row.title),
      stateName: text(row.state_name),
      stateType: text(row.state_type),
      draft: typeof row.draft === "boolean" ? row.draft : null,
      agentKey: text(row.agent_key),
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      createdAt: text(row.created_at),
      updatedAt: text(row.updated_at),
      author: text(row.author),
      linkedTicket: row.linked_ticket_key
        ? { key: String(row.linked_ticket_key), title: text(row.linked_ticket_title) }
        : null,
      mergedAt: text(row.merged_at),
      additions: nullableNum(row.additions),
      deletions: nullableNum(row.deletions),
      ciStatus: text(row.ci_status),
      repo: text(row.scope_key),
      url: text(row.url),
      reviewState: text(row.review_state),
      headBranch: text(row.head_branch),
      mergeMs: row.merged_at && row.created_at ? new Date(String(row.merged_at)).getTime() - new Date(String(row.created_at)).getTime() : null,
  })).map((pull) => ({
    ...pull,
    // PRJ-624 review queue, same rules as the /pulls page buckets.
    reviewBucket: reviewBucket(pull),
    ...(withChecklist ? { reviewChecklist: reviewChecklist(pull) } : {}),
  }));
  const counts = bucketCounts(allPulls);
  const pulls = bucket ? bucketPulls(allPulls, bucket as ReviewBucket) : allPulls;
  // view=compact also drops the dashboard aggregates; fields= alone only
  // shapes the pull items and keeps them.
  if (fieldset?.view === "compact") {
    return { pulls: applyFieldset(pulls, fieldset), ...fieldsetEcho(fieldset) };
  }
  return {
    pulls: applyFieldset(pulls, fieldset),
    ...fieldsetEcho(fieldset),
    bucket,
    bucketCounts: counts,
    weeks: weeks.map((row) => ({ week: day(row.week) ?? "", opened: num(row.opened), merged: num(row.merged) })),
    medianMergeMs: median(medians.map((row) => num(row.ms)).filter((value) => value > 0)),
    sizes: [
      { label: "< 50 lines", count: num(size.small) },
      { label: "50–299", count: num(size.medium) },
      { label: "300+", count: num(size.large) },
    ],
  };
}

export async function ciReport(sql: Sql, query: { repo?: string }, fieldset?: ParsedFieldset) {
  const params: unknown[] = [];
  const repoSql = query.repo ? (params.push(query.repo), `WHERE repo = $1`) : "";
  const latest = await sql.query(
    `SELECT DISTINCT ON (repo) repo, ref, sha, conclusion, recorded_at
     FROM repo_ci_checks ${repoSql}
     ORDER BY repo, recorded_at DESC`,
    params,
  );
  const weeks = await sql.query(
    `SELECT to_char(date_trunc('week', recorded_at), 'YYYY-MM-DD') AS week, repo,
            count(*) FILTER (WHERE conclusion IN ('success', 'passed'))::int AS passed,
            count(*) FILTER (WHERE conclusion NOT IN ('success', 'passed', 'pending', 'queued', 'in_progress', 'neutral', 'skipped'))::int AS failed
     FROM repo_ci_checks ${repoSql}
     GROUP BY 1, 2
     ORDER BY 1, 2`,
    params,
  );
  const repos = latest.map((row) => ({
    repo: text(row.repo) ?? "",
    ref: text(row.ref),
    sha: text(row.sha),
    conclusion: text(row.conclusion) ?? "unknown",
    recordedAt: text(row.recorded_at),
  }));
  // view=compact drops the weekly history; fields= alone keeps it.
  if (fieldset?.view === "compact") {
    return { repos: applyFieldset(repos, fieldset), ...fieldsetEcho(fieldset) };
  }
  return {
    repos: applyFieldset(repos, fieldset),
    ...fieldsetEcho(fieldset),
    weeks: weeks.map((row) => ({
      week: day(row.week) ?? "",
      repo: text(row.repo) ?? "",
      passed: num(row.passed),
      failed: num(row.failed),
    })),
  };
}

export async function pendingIssues(
  sql: Sql,
  query: { repo?: string; state?: string; agent?: string; label?: string; limit?: string; offset?: string; include?: string },
  fieldset?: ParsedFieldset,
) {
  const parsedPage = parsePendingPage(query);
  const page = { ...parsedPage, includeBody: parsedPage.includeBody || (fieldset?.fields?.includes("body") ?? false) };
  const where = ["TRUE"];
  const params: unknown[] = [];
  if (query.repo) bindWhere(where, params, "p.repo = ?", query.repo);
  if (query.state) bindWhere(where, params, "p.state = ?", query.state);
  if (query.agent) bindWhere(where, params, "p.agent_key = ?", query.agent);
  if (query.label) bindWhere(where, params, "p.labels @> ?::jsonb", JSON.stringify([query.label]));
  const whereSql = where.join(" AND ");
  // PRJ-610: paginate, drop bodies unless include=body, facets for counts.
  // PRJ-612: rows + totals + facets concurrently.
  const bodyColumn = page.includeBody ? "p.body," : "";
  const [rows, refreshed, facetRows] = await Promise.all([
    sql.query(
      `SELECT p.repo, p.number, p.title, p.url, p.state, p.updated_at, p.synced_at, ${bodyColumn} p.labels, p.agent_key,
          n.number AS prj_number
       FROM github_pending_issues p
       LEFT JOIN native_tickets n ON lower(n.origin_repo) = lower(p.repo) AND n.origin_number = p.number
       WHERE ${whereSql}
       ORDER BY p.repo, p.updated_at DESC NULLS LAST
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, page.limit, page.offset],
    ),
    sql.query(
      `SELECT max(p.synced_at) AS synced_at, count(*)::int AS total,
              (SELECT count(*)::int FROM github_pending_issues) AS overall
       FROM github_pending_issues p WHERE ${whereSql}`,
      params,
    ),
    sql.query(
      `SELECT 'repo' AS facet, p.repo AS key, count(*)::int AS count FROM github_pending_issues p WHERE ${whereSql} GROUP BY p.repo
       UNION ALL
       SELECT 'state', coalesce(p.state, '(none)'), count(*)::int FROM github_pending_issues p WHERE ${whereSql} GROUP BY p.state
       UNION ALL
       SELECT 'agent', coalesce(p.agent_key, '(unassigned)'), count(*)::int FROM github_pending_issues p WHERE ${whereSql} GROUP BY p.agent_key
       ORDER BY facet, count DESC, key`,
      params,
    ),
  ]);
  const facets: Record<string, { key: string; count: number }[]> = { repo: [], state: [], agent: [] };
  for (const row of facetRows) {
    const facet = text(row.facet) ?? "";
    if (facets[facet]) facets[facet].push({ key: text(row.key) ?? "", count: num(row.count) });
  }
  return {
    refreshedAt: text(refreshed[0]?.synced_at),
    // total = rows matching the filters (was: unfiltered count); overall keeps that.
    total: num(refreshed[0]?.total),
    overall: num(refreshed[0]?.overall),
    limit: page.limit,
    offset: page.offset,
    facets,
    ...fieldsetEcho(fieldset),
    issues: applyFieldset(rows.map((row) => ({
      repo: text(row.repo) ?? "",
      number: num(row.number),
      title: text(row.title),
      url: text(row.url),
      state: text(row.state),
      updatedAt: text(row.updated_at),
      ...(page.includeBody ? { body: text(row.body) } : {}),
      labels: Array.isArray(row.labels) ? row.labels.map(String) : [],
      agentKey: text(row.agent_key),
      prjKey: row.prj_number == null ? null : `PRJ-${num(row.prj_number)}`,
    })), fieldset),
  };
}

export async function repoMaps(sql: Sql) {
  const rows = await sql`WITH repos AS (
      SELECT (s.config->>'owner') || '/' || (s.config->>'repo') AS repo
      FROM sources s
      WHERE s.kind = 'github' AND COALESCE(s.config->>'repo', '') <> ''
      UNION
      SELECT repo FROM github_pending_issues
      UNION
      SELECT scope_key FROM issues WHERE source_kind = 'github' AND scope_key IS NOT NULL
    )
    SELECT r.repo, m.project_id, p.name AS project_name
    FROM repos r
    LEFT JOIN repo_project_map m ON m.repo = r.repo
    LEFT JOIN projects p ON p.id = m.project_id
    WHERE r.repo IS NOT NULL
    ORDER BY (m.project_id IS NULL) DESC, r.repo`;
  return {
    maps: rows.map((row) => ({
      repo: text(row.repo) ?? "",
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      unmapped: text(row.project_id) == null,
    })),
  };
}

export async function saveRepoMap(sql: Sql, repo: string, projectId: string | null) {
  if (!projectId) {
    await sql`DELETE FROM repo_project_map WHERE repo = ${repo}`;
    return;
  }
  await sql`INSERT INTO repo_project_map (repo, project_id) VALUES (${repo}, ${projectId})
    ON CONFLICT (account_id, repo) DO UPDATE SET project_id = EXCLUDED.project_id, updated_at = now()`;
  await sql`UPDATE issues SET project_id = ${projectId}
    WHERE source_kind = 'github' AND scope_key = ${repo} AND project_id IS NULL`;
}
export async function dataQuality(sql: Sql) {
  const known = KNOWN_AGENTS.map((key) => `'${key}'`).join(", ");
  const canonical = canonicalAgentSql("agent_key");
  const rows = await sql`SELECT
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND (agent_key IS NULL OR agent_key = ''))::int AS completed_unattributed,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND agent_key IS NOT NULL AND agent_key <> '' AND picked_up_at IS NULL)::int AS completed_no_pickup,
      count(*) FILTER (WHERE deleted_at IS NULL AND agent_key IS NOT NULL AND agent_key <> '' AND ${sql.unsafe(canonical)} NOT IN (${sql.unsafe(known)}))::int AS unknown_agent,
      count(*) FILTER (WHERE deleted_at IS NULL AND project_id IS NULL)::int AS no_project,
      count(*) FILTER (WHERE deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM issue_events e WHERE e.issue_id = issues.id))::int AS no_events,
      count(*) FILTER (WHERE deleted_at IS NULL AND created_at IS NOT NULL AND EXISTS (
        SELECT 1 FROM issue_events e WHERE e.issue_id = issues.id
      ) AND created_at < (
        SELECT min(e.occurred_at) FROM issue_events e WHERE e.issue_id = issues.id
      ) - interval '1 minute')::int AS history_starts_late
    FROM issues`;
  const row = rows[0] ?? {};
  return {
    knownAgents: [...KNOWN_AGENTS],
    completedUnattributed: num(row.completed_unattributed),
    completedNoPickup: num(row.completed_no_pickup),
    unknownAgent: num(row.unknown_agent),
    noProject: num(row.no_project),
    noEvents: num(row.no_events),
    historyStartsLate: num(row.history_starts_late),
  };
}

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

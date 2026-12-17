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
export * from "./read-shared.ts";
export * from "./read-search.ts";
export * from "./read-pulls.ts";
export * from "./read-blockers.ts";
export * from "./read-issues.ts";
export * from "./read-projects.ts";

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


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

/** Pulls reads (PRJ-755). */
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

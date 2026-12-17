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
import { blockersReport } from "./read-blockers.ts";

/** Project detail/brief reads (PRJ-755). */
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


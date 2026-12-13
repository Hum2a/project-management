import {
  agentKeysMatching,
  bucketDurations,
  calendarDay,
  canonicalAgentKey,
  canonicalAgentSql,
  classifySearch,
  headlineOptions,
  likePattern,
  completionStreak,
  DEFAULT_TIME_ZONE,
  isPullRequestUrl,
  issueFilterSql,
  KNOWN_AGENTS,
  median,
  projectEta,
  resolveTimeZone,
  STALE_AFTER_MS,
} from "@pm/core";
import { day, nullableNum, num, text, type Sql } from "./db.ts";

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

const ISSUE_COLUMNS = `i.id, i.identifier, i.title, i.state_name, i.state_type, i.priority, i.estimate, i.agent_key,
  i.project_id, p.name AS project_name, m.name AS milestone_name, u.name AS assignee_name,
  i.created_at, i.completed_at, i.archived_at, i.deleted_at, i.url, i.blocked, i.started_at, i.updated_at, i.picked_up_at`;

function issueItem(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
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
  };
}

const ISSUE_FROM = `FROM issues i
  LEFT JOIN projects p ON p.id = i.project_id
  LEFT JOIN milestones m ON m.id = i.milestone_id
  LEFT JOIN users u ON u.id = i.assignee_id`;

export async function overview(sql: Sql, zone?: string) {
  const week = weekStartSql(zone);
  const completedDay = `to_char(${localTs("completed_at", zone)}, 'YYYY-MM-DD')`;
  const createdWeek = `to_char(date_trunc('week', ${localTs("created_at", zone)}), 'YYYY-MM-DD')`;
  const doneWeek = `to_char(date_trunc('week', ${localTs("completed_at", zone)}), 'YYYY-MM-DD')`;
  const totalsRows = await sql`SELECT
      count(*)::int AS created,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS completed,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS in_flight,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE archived_at IS NOT NULL AND deleted_at IS NULL)::int AS archived,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled,
      count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted,
      count(*) FILTER (WHERE blocked AND deleted_at IS NULL)::int AS blocked,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL AND coalesce(updated_at, started_at) < now() - interval '7 days')::int AS stale
    FROM issues`;
  const totals = totalsRows[0] ?? {};
  const compareRows = await sql`SELECT
      count(*) FILTER (WHERE created_at >= ${sql.unsafe(week)})::int AS this_created,
      count(*) FILTER (WHERE created_at >= ${sql.unsafe(week)} - interval '7 days' AND created_at < ${sql.unsafe(week)})::int AS last_created,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS this_completed,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} - interval '7 days' AND completed_at < ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS last_completed
    FROM issues`;
  const compare = compareRows[0] ?? {};
  const weekRows = await sql`SELECT week,
      coalesce(sum(created), 0)::int AS created,
      coalesce(sum(completed), 0)::int AS completed
    FROM (
      SELECT ${sql.unsafe(createdWeek)} AS week, count(*)::int AS created, 0 AS completed
      FROM issues WHERE created_at IS NOT NULL GROUP BY 1
      UNION ALL
      SELECT ${sql.unsafe(doneWeek)} AS week, 0, count(*)::int
      FROM issues WHERE completed_at IS NOT NULL AND deleted_at IS NULL GROUP BY 1
    ) points
    GROUP BY week ORDER BY week`;
  const dayRows = await sql`SELECT DISTINCT ${sql.unsafe(completedDay)} AS day
    FROM issues WHERE completed_at IS NOT NULL AND deleted_at IS NULL`;
  const today = calendarDay(new Date(), zoneName(zone));
  const githubRows = await sql`SELECT
      (SELECT count(*)::int FROM github_pending_issues WHERE state = 'open') AS pending,
      (SELECT count(*)::int FROM attachments WHERE deleted_at IS NULL AND url ~* 'github\\.com/.+/pull/[0-9]+') AS linked`;
  const syncRows = await sql`SELECT cursor, github_status, last_error, updated_at FROM sync_state WHERE id = 1`;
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
      pending: num(githubRows[0]?.pending),
      linkedPullRequests: num(githubRows[0]?.linked),
      status: text(sync?.github_status) === "ok" || text(sync?.github_status) === "skipped" ? text(sync?.github_status) : "unknown",
    },
    sync: {
      phase: cursor.phase ?? "teams",
      updatedAt: text(sync?.updated_at),
      lastError: text(sync?.last_error),
    },
    staleAfterMs: STALE_AFTER_MS,
    timeZone: zoneName(zone),
  };
}

export async function agents(sql: Sql, zone?: string) {
  const week = weekStartSql(zone);
  const key = canonicalAgentSql("agent_key");
  const rows = await sql`SELECT ${sql.unsafe(key)} AS agent_key,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS this_week,
      count(*) FILTER (WHERE completed_at >= ${sql.unsafe(week)} - interval '7 days' AND completed_at < ${sql.unsafe(week)} AND deleted_at IS NULL)::int AS last_week,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - picked_up_at)) * 1000)
        FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND picked_up_at IS NOT NULL AND completed_at IS NOT NULL) AS median_cycle_ms,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (completed_at - created_at)) * 1000)
        FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND created_at IS NOT NULL AND completed_at IS NOT NULL) AS median_lead_ms
    FROM issues
    WHERE agent_key IS NOT NULL AND agent_key <> ''
    GROUP BY 1
    ORDER BY done DESC, agent_key`;
  return {
    agents: rows.map((row) => ({
      agentKey: canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key),
      done: num(row.done),
      inProgress: num(row.in_progress),
      inReview: num(row.in_review),
      wip: num(row.in_progress) + num(row.in_review),
      canceled: num(row.canceled),
      thisWeek: num(row.this_week),
      lastWeek: num(row.last_week),
      medianCycleMs: nullableNum(row.median_cycle_ms),
      medianLeadMs: nullableNum(row.median_lead_ms),
    })),
  };
}

export async function agentProfile(sql: Sql, agentKey: string, zone?: string) {
  const canonical = canonicalAgentKey(agentKey) ?? agentKey;
  const keySql = canonicalAgentSql("agent_key");
  const keySqlI = canonicalAgentSql("i.agent_key");
  const heatDay = `to_char(date_trunc('day', ${localTs("e.occurred_at", zone)}), 'YYYY-MM-DD')`;
  const doneWeek = `to_char(date_trunc('week', ${localTs("completed_at", zone)}), 'YYYY-MM-DD')`;
  const summaryRows = await sql`SELECT
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') NOT ILIKE '%review%' AND deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS in_review,
      count(*) FILTER (WHERE state_type = 'canceled' AND deleted_at IS NULL)::int AS canceled
    FROM issues WHERE ${sql.unsafe(keySql)} = ${canonical}`;
  const summary = summaryRows[0] ?? {};
  const heatRows = await sql`SELECT ${sql.unsafe(heatDay)} AS day, count(*)::int AS count
    FROM issue_events e
    JOIN issues i ON i.id = e.issue_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND e.occurred_at >= now() - interval '371 days'
    GROUP BY 1 ORDER BY 1`;
  const weekRows = await sql`SELECT ${sql.unsafe(doneWeek)} AS week, count(*)::int AS done
    FROM issues
    WHERE ${sql.unsafe(keySql)} = ${canonical} AND completed_at IS NOT NULL AND deleted_at IS NULL
    GROUP BY 1 ORDER BY 1`;
  const durationRows = await sql`SELECT
      extract(epoch FROM (completed_at - picked_up_at)) * 1000 AS cycle_ms,
      extract(epoch FROM (completed_at - created_at)) * 1000 AS lead_ms
    FROM issues
    WHERE ${sql.unsafe(keySql)} = ${canonical} AND state_type = 'completed' AND deleted_at IS NULL AND completed_at IS NOT NULL`;
  const cycles = durationRows.map((row) => nullableNum(row.cycle_ms)).filter((value): value is number => value != null && value >= 0);
  const leads = durationRows.map((row) => nullableNum(row.lead_ms)).filter((value): value is number => value != null && value >= 0);
  const projectRows = await sql`SELECT i.project_id, coalesce(p.name, 'No project') AS project_name,
      count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_progress,
      count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_review
    FROM issues i LEFT JOIN projects p ON p.id = i.project_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical}
    GROUP BY i.project_id, p.name
    ORDER BY done DESC`;
  const wip = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND i.state_type = 'started' AND i.deleted_at IS NULL
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`;
  const recent = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND i.state_type = 'completed' AND i.deleted_at IS NULL
    ORDER BY i.completed_at DESC NULLS LAST LIMIT 8`;
  const aliasMatch = agentKeysMatching(canonical)
    .map((key) => `e.payload->>'from' = '${key}' OR e.payload->>'to' = '${key}'`)
    .join(" OR ");
  const handoffRows = await sql`SELECT e.occurred_at, e.issue_id, i.identifier, i.title, e.payload
    FROM issue_events e JOIN issues i ON i.id = e.issue_id
    WHERE e.event_type = 'agent_changed'
      AND (${sql.unsafe(aliasMatch || "false")})
    ORDER BY e.occurred_at DESC LIMIT 40`;
  const prRows = await sql`SELECT a.title, a.url, i.identifier, i.id AS issue_id
    FROM attachments a JOIN issues i ON i.id = a.issue_id
    WHERE ${sql.unsafe(keySqlI)} = ${canonical} AND a.deleted_at IS NULL AND a.url ~* 'github\\.com/.+/pull/[0-9]+'
    ORDER BY a.created_at DESC NULLS LAST LIMIT 20`;
  return {
    agentKey: canonical,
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
  };
}

export async function projects(sql: Sql) {
  const rows = await sql`SELECT p.id, p.name, p.state, p.progress, p.archived_at, p.target_date,
      count(i.id)::int AS issue_count,
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS completed_count,
      count(i.id) FILTER (WHERE i.state_type = 'started' AND i.deleted_at IS NULL)::int AS started_count
    FROM projects p
    LEFT JOIN issues i ON i.project_id = p.id
    GROUP BY p.id
    ORDER BY p.name`;
  return {
    projects: rows.map((row) => ({
      id: String(row.id),
      name: text(row.name),
      state: text(row.state),
      progress: nullableNum(row.progress),
      archivedAt: text(row.archived_at),
      targetDate: text(row.target_date),
      issueCount: num(row.issue_count),
      completedCount: num(row.completed_count),
      startedCount: num(row.started_count),
    })),
  };
}

export async function projectDetail(sql: Sql, id: string) {
  const rows = await sql`SELECT id, name, description, state, progress, archived_at, target_date, url FROM projects WHERE id = ${id} OR slug = ${id} LIMIT 1`;
  const project = rows[0];
  if (!project) return null;
  const projectId = String(project.id);
  const milestones = await sql`SELECT m.id, m.name, m.target_date,
      count(i.id)::int AS issue_count,
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS completed_count
    FROM milestones m
    LEFT JOIN issues i ON i.milestone_id = m.id
    WHERE m.project_id = ${projectId}
    GROUP BY m.id
    ORDER BY m.sort_order NULLS LAST, m.name`;
  const states = await sql`SELECT coalesce(state_name, 'Unknown') AS state_name, coalesce(state_type, 'unknown') AS state_type, count(*)::int AS count
    FROM issues WHERE project_id = ${projectId} AND deleted_at IS NULL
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
    WHERE project_id = ${projectId}
    GROUP BY week, week_start
    ORDER BY week_start`;
  const people = await sql`SELECT coalesce(${sql.unsafe(canonicalAgentSql("agent_key"))}, 'unassigned') AS agent_key,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'started' AND deleted_at IS NULL)::int AS in_progress
    FROM issues WHERE project_id = ${projectId}
    GROUP BY 1 ORDER BY done DESC`;
  const remainingRows = await sql`SELECT
      count(*) FILTER (WHERE state_type NOT IN ('completed', 'canceled') AND deleted_at IS NULL)::int AS remaining,
      count(*) FILTER (WHERE completed_at >= now() - interval '28 days' AND deleted_at IS NULL)::int AS recent_done
    FROM issues WHERE project_id = ${projectId}`;
  const remaining = remainingRows[0] ?? {};
  const blocked = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.project_id = ${projectId} AND i.blocked AND i.deleted_at IS NULL
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`;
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
      agentKey: canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key),
      done: num(row.done),
      inProgress: num(row.in_progress),
    })),
    eta: projectEta(num(remaining.remaining), num(remaining.recent_done), new Date()),
    blocked: blocked.map((row) => issueItem(row)),
  };
}

export async function flow(sql: Sql, zone?: string) {
  const name = zoneName(zone);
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
      FROM generate_series(now() - interval '16 weeks', now(), interval '1 week') AS gs
    ) weeks
    GROUP BY week, week_end
    ORDER BY week_end`;
  const throughput = await sql`SELECT week, coalesce(sum(created), 0)::int AS created, coalesce(sum(completed), 0)::int AS completed
    FROM (
      SELECT ${sql.unsafe(createdWeek)} AS week, count(*)::int AS created, 0 AS completed
      FROM issues WHERE created_at >= now() - interval '16 weeks' GROUP BY 1
      UNION ALL
      SELECT ${sql.unsafe(doneWeek)}, 0, count(*)::int
      FROM issues WHERE completed_at >= now() - interval '16 weeks' AND deleted_at IS NULL GROUP BY 1
    ) points GROUP BY week ORDER BY week`;
  const ages = await sql`SELECT
      count(*) FILTER (WHERE age < interval '7 days')::int AS under_week,
      count(*) FILTER (WHERE age >= interval '7 days' AND age < interval '30 days')::int AS under_month,
      count(*) FILTER (WHERE age >= interval '30 days' AND age < interval '90 days')::int AS under_quarter,
      count(*) FILTER (WHERE age >= interval '90 days')::int AS older
    FROM (
      SELECT now() - created_at AS age FROM issues
      WHERE deleted_at IS NULL AND state_type IN ('backlog', 'unstarted', 'triage') AND created_at IS NOT NULL
    ) ages`;
  const age = ages[0] ?? {};
  const stale = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.deleted_at IS NULL AND i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%'
      AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days'
    ORDER BY coalesce(i.updated_at, i.started_at) ASC LIMIT 25`;
  const blocked = await sql`SELECT ${sql.unsafe(ISSUE_COLUMNS)} ${sql.unsafe(ISSUE_FROM)}
    WHERE i.deleted_at IS NULL AND i.blocked
    ORDER BY i.updated_at DESC NULLS LAST LIMIT 25`;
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
    note: "Cumulative flow uses created, started, completed, and canceled timestamps. Review bands follow state-change history in Europe/London weeks, and fall back to the current state name only when an issue has no state events.",
  };
}

export async function activity(sql: Sql, before: string | null, limit: number) {
  const rows = before
    ? await sql`SELECT e.id, e.event_type, e.occurred_at, e.actor_name, e.source, e.payload, i.id AS issue_id, i.identifier, i.title, i.agent_key
        FROM issue_events e LEFT JOIN issues i ON i.id = e.issue_id
        WHERE e.occurred_at < ${before}::timestamptz
        ORDER BY e.occurred_at DESC, e.id DESC LIMIT ${limit}`
    : await sql`SELECT e.id, e.event_type, e.occurred_at, e.actor_name, e.source, e.payload, i.id AS issue_id, i.identifier, i.title, i.agent_key
        FROM issue_events e LEFT JOIN issues i ON i.id = e.issue_id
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
      agentKey: canonicalAgentKey(text(row.agent_key)),
    })),
    timeZone: DEFAULT_TIME_ZONE,
  };
}

export async function patterns(sql: Sql, zone?: string) {
  const name = zoneName(zone);
  const hours = await sql`SELECT extract(hour FROM occurred_at AT TIME ZONE ${name})::int AS hour, count(*)::int AS count
    FROM issue_events GROUP BY 1 ORDER BY 1`;
  const days = await sql`SELECT extract(dow FROM occurred_at AT TIME ZONE ${name})::int AS dow, count(*)::int AS count
    FROM issue_events GROUP BY 1 ORDER BY 1`;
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
  blocked?: string;
  stale?: string;
  sort?: string;
  dir?: string;
  page?: string;
  noagent?: string;
  nopickup?: string;
  unknownagent?: string;
  noproject?: string;
}

export async function issueList(sql: Sql, query: IssueQuery) {
  const filter = issueFilterSql(query);
  const limit = 40;
  const offset = (filter.page - 1) * limit;
  const listSql = `SELECT ${ISSUE_COLUMNS} ${ISSUE_FROM} ${filter.whereSql} ${filter.orderSql} LIMIT ${limit} OFFSET ${offset}`;
  const countSql = `SELECT count(*)::int AS total FROM issues i ${filter.whereSql}`;
  const [rows, counts] = await Promise.all([sql.query(listSql, filter.params), sql.query(countSql, filter.params)]);
  return {
    page: filter.page,
    pageSize: limit,
    total: num(counts[0]?.total),
    issues: rows.map((row) => issueItem(row)),
  };
}

export async function issueDetail(sql: Sql, id: string) {
  const rows = await sql.query(
    `SELECT ${ISSUE_COLUMNS}, i.description, i.estimate, i.picked_up_at, i.canceled_at, i.labels, t.name AS team_name
     ${ISSUE_FROM}
     LEFT JOIN teams t ON t.id = i.team_id
     WHERE i.id = $1 OR i.identifier = $1
     ORDER BY CASE WHEN i.id = $1 THEN 0 ELSE 1 END
     LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const issueId = String(row.id);
  const events = await sql`SELECT id, event_type, occurred_at, actor_name, source, payload
    FROM issue_events WHERE issue_id = ${issueId} ORDER BY occurred_at ASC, id ASC`;
  const comments = await sql`SELECT id, body, user_name, created_at, deleted_at FROM comments WHERE issue_id = ${issueId} ORDER BY created_at ASC`;
  const attachments = await sql`SELECT id, title, url, source_type, created_at, deleted_at FROM attachments WHERE issue_id = ${issueId} ORDER BY created_at ASC`;
  return {
    ...issueItem(row),
    description: text(row.description),
    estimate: nullableNum(row.estimate),
    pickedUpAt: text(row.picked_up_at),
    canceledAt: text(row.canceled_at),
    teamName: text(row.team_name),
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
      createdAt: text(comment.created_at),
      deletedAt: text(comment.deleted_at),
    })),
    attachments: attachments.map((attachment) => ({
      id: String(attachment.id),
      title: text(attachment.title),
      url: text(attachment.url),
      sourceType: text(attachment.source_type),
      createdAt: text(attachment.created_at),
      deletedAt: text(attachment.deleted_at),
      pullRequest: isPullRequestUrl(text(attachment.url)),
    })),
  };
}

export async function meta(sql: Sql) {
  const [agentRows, projectRows, milestoneRows, stateRows, labelRows, teamRows, assigneeRows, cycleRows, estimateRows] = await Promise.all([
    sql`SELECT DISTINCT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key FROM issues WHERE agent_key IS NOT NULL AND agent_key <> '' ORDER BY 1`,
    sql`SELECT id, name FROM projects ORDER BY name`,
    sql`SELECT id, name, project_id FROM milestones ORDER BY name`,
    sql`SELECT DISTINCT state_name, state_type FROM issues WHERE state_name IS NOT NULL ORDER BY 1`,
    sql`SELECT id, name FROM labels WHERE is_group = false AND deleted_at IS NULL ORDER BY name`,
    sql`SELECT id, key, name FROM teams ORDER BY key NULLS LAST, name`,
    sql`SELECT id, coalesce(display_name, name) AS name FROM users ORDER BY 2`,
    sql`SELECT id, name, number FROM cycles ORDER BY ends_at DESC NULLS LAST, number DESC NULLS LAST`,
    sql`SELECT DISTINCT estimate FROM issues WHERE estimate IS NOT NULL ORDER BY 1`,
  ]);
  return {
    agents: [...new Set(agentRows.map((row) => canonicalAgentKey(String(row.agent_key)) ?? String(row.agent_key)))].sort(),
    projects: projectRows.map((row) => ({ id: String(row.id), name: text(row.name) })),
    milestones: milestoneRows.map((row) => ({ id: String(row.id), name: text(row.name), projectId: text(row.project_id) })),
    states: stateRows.map((row) => ({ name: text(row.state_name), type: text(row.state_type) })),
    labels: labelRows.map((row) => ({ id: String(row.id), name: text(row.name) })),
    teams: teamRows.map((row) => ({ id: String(row.id), key: text(row.key), name: text(row.name) })),
    assignees: assigneeRows.map((row) => ({ id: String(row.id), name: text(row.name) })),
    cycles: cycleRows.map((row) => ({ id: String(row.id), name: text(row.name), number: nullableNum(row.number) })),
    estimates: estimateRows.map((row) => num(row.estimate)),
  };
}

export async function search(sql: Sql, q: string) {
  const classified = classifySearch(q);
  if (classified.mode === "empty") {
    return { mode: classified.mode, issues: [], projects: [], agents: [], comments: [], documents: [] };
  }
  const ready = await sql`SELECT count(*)::int AS ready FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'search_vector'
      AND table_name IN ('issues', 'comments', 'documents')`;
  const mode = classified.mode === "fulltext" && num(ready[0]?.ready) === 3 ? "fulltext" : "prefix";
  const term = likePattern(classified.text);
  const projectsFound = await sql`SELECT id, name FROM projects WHERE name ILIKE ${term} ESCAPE '\\' ORDER BY name LIMIT 5`;
  const agentsFound = await sql`SELECT ${sql.unsafe(canonicalAgentSql("agent_key"))} AS agent_key, count(*)::int AS done FROM issues
    WHERE agent_key IS NOT NULL AND agent_key ILIKE ${term} ESCAPE '\\'
    GROUP BY 1 ORDER BY done DESC LIMIT 5`;
  const issues = mode === "fulltext"
    ? await sql`SELECT id, identifier, title, agent_key,
        ts_headline('english', coalesce(title, '') || ' ' || coalesce(description, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
      FROM issues
      WHERE search_vector @@ websearch_to_tsquery('english', ${classified.text})
        OR identifier ILIKE ${term} ESCAPE '\\'
        OR title ILIKE ${term} ESCAPE '\\'
      ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST, updated_at DESC NULLS LAST
      LIMIT 12`
    : await sql`SELECT id, identifier, title, agent_key, left(coalesce(title, identifier, ''), 160) AS snippet FROM issues
      WHERE identifier ILIKE ${term} ESCAPE '\\' OR title ILIKE ${term} ESCAPE '\\' OR coalesce(description, '') ILIKE ${term} ESCAPE '\\'
      ORDER BY updated_at DESC NULLS LAST LIMIT 12`;
  const commentsFound = mode === "fulltext"
    ? await sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title,
        ts_headline('english', coalesce(c.body, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
      FROM comments c INNER JOIN issues i ON i.id = c.issue_id
      WHERE c.deleted_at IS NULL AND c.search_vector @@ websearch_to_tsquery('english', ${classified.text})
      ORDER BY ts_rank(c.search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
      LIMIT 8`
    : await sql`SELECT c.id, c.body, i.id AS issue_id, i.identifier, i.title, left(coalesce(c.body, ''), 160) AS snippet
      FROM comments c INNER JOIN issues i ON i.id = c.issue_id
      WHERE c.deleted_at IS NULL AND coalesce(c.body, '') ILIKE ${term} ESCAPE '\\'
      ORDER BY c.created_at DESC NULLS LAST LIMIT 8`;
  const documentsFound = mode === "fulltext"
    ? await sql`SELECT id, title, project_id,
        ts_headline('english', coalesce(title, '') || ' ' || coalesce(content, ''), websearch_to_tsquery('english', ${classified.text}), ${headlineOptions()}) AS snippet
      FROM documents
      WHERE deleted_at IS NULL AND search_vector @@ websearch_to_tsquery('english', ${classified.text})
      ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${classified.text})) DESC NULLS LAST
      LIMIT 8`
    : await sql`SELECT id, title, project_id, left(coalesce(title, ''), 160) AS snippet FROM documents
      WHERE deleted_at IS NULL AND (coalesce(title, '') ILIKE ${term} ESCAPE '\\' OR coalesce(content, '') ILIKE ${term} ESCAPE '\\')
      ORDER BY updated_at DESC NULLS LAST LIMIT 8`;
  return {
    mode,
    issues: issues.map((row) => ({
      id: String(row.id),
      identifier: text(row.identifier),
      title: text(row.title),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      snippet: text(row.snippet),
    })),
    projects: projectsFound.map((row) => ({ id: String(row.id), name: text(row.name) })),
    agents: agentsFound.map((row) => ({
      agentKey: canonicalAgentKey(text(row.agent_key)),
      done: num(row.done),
    })),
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
    freshness: level,
    runs,
    reconciliation,
  };
}

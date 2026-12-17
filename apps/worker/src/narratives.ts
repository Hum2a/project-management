import {
  ASK_QUERIES,
  NOTIFICATION_RULES,
  RECOMMENDED_NOTIFICATION_RULE_IDS,
  addDays,
  assembleStandup,
  assembleWeekly,
  askExamples,
  describeCounts,
  describeTopCloser,
  isMonday,
  isNotificationRule,
  likeContains,
  mondayOf,
  narrativeMode,
  notificationDrafts,
  parseModelRoute,
  projectSummaryFacts,
  routeQuestion,
  standupFacts,
  structuredProjectSummary,
  structuredStandup,
  structuredWeeklyNarrative,
  weekBounds,
  weeklyFacts,
  type AskEvidence,
  type AskPlan,
  type DigestModel,
  type InsightSnapshot,
  type ProjectSummaryFacts,
  type WeekIssue,
  type WeeklyDigest,
} from "@pm/core";
import { classifyQuestion, narrate } from "./ai.ts";
import { getSql, num, text, type Sql } from "./db.ts";
import { confirmResend, postResend } from "./digest.ts";
import type { Env } from "./env.ts";
import { publicError } from "./env.ts";

function weekIssue(row: Record<string, unknown>): WeekIssue {
  return {
    id: String(row.id),
    identifier: text(row.identifier),
    title: text(row.title),
    url: text(row.url),
    agentKey: text(row.agent_key),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    stateType: text(row.state_type),
    stateName: text(row.state_name),
    blocked: row.blocked === true,
    completedAt: text(row.completed_at),
    updatedAt: text(row.updated_at),
  };
}

async function loadWeekly(sql: Sql, weekStart: string, asOf: Date): Promise<WeeklyDigest> {
  const { start, end } = weekBounds(weekStart);
  const [completed, open, blocked, pending] = await Promise.all([
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.completed_at >= ${start}::timestamptz AND i.completed_at < ${end}::timestamptz
      ORDER BY i.completed_at DESC LIMIT 300`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND i.state_type = 'started'
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 300`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND i.blocked = true
        AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 200`,
    sql`SELECT count(*)::int AS count FROM github_pending_issues WHERE state = 'open'`,
  ]);
  return assembleWeekly({
    weekStart,
    completed: completed.map(weekIssue),
    open: open.map(weekIssue),
    blocked: blocked.map(weekIssue),
    githubPending: num(pending[0]?.count),
    asOf,
  });
}

export async function storeWeek(sql: Sql, env: Env, weekStart: string, asOf: Date): Promise<WeeklyDigest> {
  const digest = await loadWeekly(sql, weekStart, asOf);
  const facts = weeklyFacts(digest);
  const narrative = await narrate(env, sql, { kind: "weekly", subjectId: weekStart, facts }).catch(() => null);
  await sql`INSERT INTO weekly_digests (week_start, payload, narrative, narrative_model, generated_at)
    VALUES (${weekStart}::date, ${JSON.stringify(digest)}::jsonb, ${narrative?.text ?? null}, ${narrative?.model ?? null}, now())
    ON CONFLICT (account_id, week_start) DO UPDATE SET
      payload = EXCLUDED.payload,
      narrative = EXCLUDED.narrative,
      narrative_model = EXCLUDED.narrative_model,
      generated_at = now()`;
  return digest;
}

function digestFromPayload(value: unknown, weekStart: string): WeeklyDigest | null {
  if (!value || typeof value !== "object") return null;
  const record = value as WeeklyDigest;
  if (record.weekStart !== weekStart || !record.counts) return null;
  return record;
}

export async function listDigests(sql: Sql) {
  const rows = await sql`SELECT week_start::text AS week_start, generated_at, narrative IS NOT NULL AS has_narrative
    FROM weekly_digests ORDER BY week_start DESC LIMIT 52`;
  return {
    weeks: rows.map((row) => ({
      weekStart: text(row.week_start),
      generatedAt: text(row.generated_at),
      hasNarrative: row.has_narrative === true,
    })),
  };
}

export async function readDigest(sql: Sql, env: Env, weekStart: string, asOf = new Date()) {
  if (!isMonday(weekStart)) return null;
  const rows = await sql`SELECT payload, narrative, narrative_model, generated_at
    FROM weekly_digests WHERE week_start = ${weekStart}::date`;
  const stored = rows[0];
  const payload = stored ? digestFromPayload(stored.payload, weekStart) : null;
  const digest = payload ?? (await loadWeekly(sql, weekStart, asOf));
  return {
    stored: Boolean(stored),
    aiConfigured: Boolean(env.AI),
    generatedAt: stored ? text(stored.generated_at) : null,
    narrative: stored ? text(stored.narrative) : null,
    model: stored ? text(stored.narrative_model) : null,
    structured: structuredWeeklyNarrative(digest),
    digest,
  };
}

export async function projectSummary(sql: Sql, env: Env, projectId: string, refresh: boolean) {
  const projects = await sql`SELECT id, name, state, target_date FROM projects WHERE id = ${projectId}`;
  const project = projects[0];
  if (!project) return null;
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const [issues, updates] = await Promise.all([
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.project_id = ${projectId} AND i.deleted_at IS NULL AND i.archived_at IS NULL
        AND (
          (i.state_type = 'completed' AND i.completed_at >= ${since}::timestamptz)
          OR i.state_type = 'started'
          OR i.blocked = true
        )
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 80`,
    sql`SELECT created_at, health, body FROM project_updates
      WHERE project_id = ${projectId} AND deleted_at IS NULL
      ORDER BY created_at DESC NULLS LAST LIMIT 3`,
  ]);
  const rows = issues.map(weekIssue);
  const facts: ProjectSummaryFacts = {
    projectId,
    name: text(project.name) ?? "Project",
    state: text(project.state),
    targetDate: text(project.target_date),
    counts: {
      completedRecent: rows.filter((issue) => issue.stateType === "completed").length,
      inProgress: rows.filter((issue) => issue.stateType === "started" && !(issue.stateName ?? "").toLowerCase().includes("review")).length,
      inReview: rows.filter((issue) => issue.stateType === "started" && (issue.stateName ?? "").toLowerCase().includes("review")).length,
      blocked: rows.filter((issue) => issue.blocked && issue.stateType !== "completed").length,
    },
    completedRecent: rows.filter((issue) => issue.stateType === "completed"),
    inProgress: rows.filter((issue) => issue.stateType === "started"),
    blocked: rows.filter((issue) => issue.blocked),
    updates: updates.map((row) => ({
      createdAt: text(row.created_at),
      health: text(row.health),
      body: (text(row.body) ?? "").slice(0, 280),
    })),
  };
  const narrative = await narrate(env, sql, {
    kind: "project",
    subjectId: projectId,
    facts: projectSummaryFacts(facts),
    refresh,
    cacheOnly: narrativeMode(refresh) === "cache-only",
  }).catch(() => null);
  const citations = [...facts.completedRecent, ...facts.blocked].slice(0, 12).map((issue) => ({
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
  }));
  return {
    aiConfigured: Boolean(env.AI),
    structured: structuredProjectSummary(facts),
    narrative: narrative?.text ?? null,
    model: narrative?.model ?? null,
    cached: narrative?.cached ?? false,
    limited: narrative?.limited ?? false,
    limitedReason: narrative?.limitedReason ?? null,
    narrativePending: narrative?.pending ?? false,
    narrativeGeneratedAt: narrative?.generatedAt ?? null,
    citations,
  };
}

export async function agentStandup(sql: Sql, env: Env, agentKey: string, weekStart: string, refresh: boolean) {
  if (!isMonday(weekStart)) return { error: "week must start on Monday" as const };
  const { start, end } = weekBounds(weekStart);
  const [completed, open, blocked] = await Promise.all([
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.agent_key = ${agentKey}
        AND i.completed_at >= ${start}::timestamptz AND i.completed_at < ${end}::timestamptz
      ORDER BY i.completed_at DESC LIMIT 80`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND i.agent_key = ${agentKey} AND i.state_type = 'started'
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 80`,
    sql`SELECT i.id, i.identifier, i.title, i.url, i.agent_key, i.project_id, p.name AS project_name,
        i.state_type, i.state_name, i.blocked, i.completed_at, i.updated_at
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND i.agent_key = ${agentKey} AND i.blocked = true
        AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
      LIMIT 40`,
  ]);
  const standup = assembleStandup({
    agentKey,
    weekStart,
    completed: completed.map(weekIssue),
    open: open.map(weekIssue),
    blocked: blocked.map(weekIssue),
  });
  const facts = standupFacts(standup);
  const narrative = await narrate(env, sql, { kind: "standup", subjectId: `${agentKey}:${weekStart}`, facts, refresh, cacheOnly: narrativeMode(refresh) === "cache-only" }).catch(() => null);
  return {
    aiConfigured: Boolean(env.AI),
    structured: structuredStandup(standup),
    narrative: narrative?.text ?? null,
    model: narrative?.model ?? null,
    cached: narrative?.cached ?? false,
    limited: narrative?.limited ?? false,
    limitedReason: narrative?.limitedReason ?? null,
    narrativePending: narrative?.pending ?? false,
    narrativeGeneratedAt: narrative?.generatedAt ?? null,
    standup,
  };
}

async function askContext(sql: Sql, now: Date) {
  const [agents, projects] = await Promise.all([
    sql`SELECT DISTINCT agent_key FROM issues WHERE agent_key IS NOT NULL AND agent_key <> '' LIMIT 100`,
    sql`SELECT name FROM projects WHERE name IS NOT NULL LIMIT 200`,
  ]);
  return {
    agents: agents.map((row) => text(row.agent_key) ?? "").filter(Boolean),
    projects: projects.map((row) => text(row.name) ?? "").filter(Boolean),
    now,
  };
}

export async function answerQuestion(sql: Sql, env: Env, question: string, now = new Date()) {
  const context = await askContext(sql, now);
  let plan = routeQuestion(question, context);
  let source: "rules" | "model" = "rules";
  if (!plan && env.AI) {
    const catalog = Object.entries(ASK_QUERIES)
      .map(([id, query]) => `${id}: ${query.description} params: ${query.params.join(", ") || "none"}`)
      .join("\n");
    const routed = await classifyQuestion(env, sql, question, catalog).catch(() => null);
    const parsed = routed ? parseModelRoute(routed, context) : null;
    if (parsed) {
      plan = parsed;
      source = "model";
    }
  }
  if (!plan) {
    return {
      answered: false,
      message: "Can't answer that yet.",
      examples: askExamples(),
      queryId: null,
      params: {},
      summary: null,
      rows: [] as AskEvidence[],
      source: null,
    };
  }
  const executed = await executeAsk(sql, plan);
  return { answered: true, message: null, examples: [], source, ...executed };
}

async function executeAsk(sql: Sql, plan: AskPlan): Promise<{ queryId: string; params: Record<string, string>; summary: string; rows: AskEvidence[] }> {
  const agent = plan.params.agent ?? "";
  const project = plan.params.project ?? "";
  const pattern = plan.params.match ? likeContains(plan.params.match) : "";
  const from = plan.params.from ? `${plan.params.from}T00:00:00.000Z` : "";
  const to = plan.params.to ? `${plan.params.to}T00:00:00.000Z` : "";

  if (plan.queryId === "top_closer" || plan.queryId === "completions_by_agent") {
    const rows = await sql`SELECT coalesce(agent_key, 'unassigned') AS agent_key, count(*)::int AS count
      FROM issues
      WHERE deleted_at IS NULL AND state_type = 'completed'
        AND completed_at >= ${from}::timestamptz AND completed_at < ${to}::timestamptz
        AND (${pattern} = '' OR title ILIKE ${pattern} ESCAPE '\\' OR coalesce(labels::text, '') ILIKE ${pattern} ESCAPE '\\')
      GROUP BY 1 ORDER BY count DESC, agent_key LIMIT 20`;
    const counts = rows.map((row) => ({ agentKey: text(row.agent_key) ?? "unassigned", count: num(row.count) }));
    const summary = plan.queryId === "top_closer"
      ? describeTopCloser(plan.params, counts)
      : describeCounts("completions", counts);
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary,
      rows: counts.map((row) => ({ label: row.agentKey, detail: `${row.count} completed`, href: `/agents/${encodeURIComponent(row.agentKey)}` })),
    };
  }

  if (plan.queryId === "agent_completed") {
    const rows = await sql`SELECT id, identifier, title FROM issues
      WHERE deleted_at IS NULL AND state_type = 'completed' AND agent_key = ${agent}
        AND completed_at >= ${from}::timestamptz AND completed_at < ${to}::timestamptz
      ORDER BY completed_at DESC LIMIT 20`;
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary: `${agent} completed ${rows.length} issue${rows.length === 1 ? "" : "s"} from ${plan.params.from} to ${plan.params.to}.`,
      rows: rows.map(evidence),
    };
  }

  if (plan.queryId === "blocked_issues" || plan.queryId === "stale_issues" || plan.queryId === "in_review") {
    const stale = plan.queryId === "stale_issues";
    const review = plan.queryId === "in_review";
    const rows = await sql`SELECT i.id, i.identifier, i.title
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.archived_at IS NULL
        AND (${agent} = '' OR i.agent_key = ${agent})
        AND (${project} = '' OR lower(p.name) = lower(${project}))
        AND (
          (${stale} = false AND ${review} = false AND i.blocked = true AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled'))
          OR (${stale} = true AND i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days')
          OR (${review} = true AND i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%')
        )
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 20`;
    const label = plan.queryId === "blocked_issues" ? "blocked" : plan.queryId === "stale_issues" ? "stale" : "in review";
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary: rows.length === 0 ? `Nothing is ${label}.` : `${rows.length} ${label}.`,
      rows: rows.map(evidence),
    };
  }

  if (plan.queryId === "project_status") {
    const rows = await sql`SELECT
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS completed,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_progress,
        count(*) FILTER (WHERE i.blocked AND i.deleted_at IS NULL)::int AS blocked
      FROM issues i JOIN projects p ON p.id = i.project_id
      WHERE lower(p.name) = lower(${project})`;
    const row = rows[0] ?? {};
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary: `${project}: ${num(row.completed)} completed, ${num(row.in_progress)} in progress, ${num(row.blocked)} blocked.`,
      rows: [
        { label: "Completed", detail: String(num(row.completed)), href: null },
        { label: "In progress", detail: String(num(row.in_progress)), href: null },
        { label: "Blocked", detail: String(num(row.blocked)), href: null },
      ],
    };
  }

  if (plan.queryId === "open_by_agent") {
    const rows = await sql`SELECT coalesce(agent_key, 'unassigned') AS agent_key, count(*)::int AS count
      FROM issues WHERE deleted_at IS NULL AND archived_at IS NULL AND state_type = 'started'
      GROUP BY 1 ORDER BY count DESC LIMIT 20`;
    const counts = rows.map((row) => ({ agentKey: text(row.agent_key) ?? "unassigned", count: num(row.count) }));
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary: describeCounts("open issues", counts),
      rows: counts.map((row) => ({ label: row.agentKey, detail: `${row.count} open`, href: `/agents/${encodeURIComponent(row.agentKey)}` })),
    };
  }

  if (plan.queryId === "github_pending") {
    const rows = await sql`SELECT count(*)::int AS count FROM github_pending_issues WHERE state = 'open'`;
    const count = num(rows[0]?.count);
    return {
      queryId: plan.queryId,
      params: plan.params,
      summary: `${count} open GitHub issues are labelled linear-pending.`,
      rows: [{ label: "linear-pending", detail: String(count), href: null }],
    };
  }

  const rows = await sql`SELECT agent_key, count(*)::int AS open_count
    FROM issues
    WHERE deleted_at IS NULL AND archived_at IS NULL AND state_type = 'started'
      AND coalesce(state_name, '') NOT ILIKE '%review%'
      AND agent_key IS NOT NULL AND agent_key <> ''
      AND coalesce(updated_at, started_at) < now() - interval '14 days'
    GROUP BY agent_key ORDER BY open_count DESC LIMIT 20`;
  const counts = rows.map((row) => ({ agentKey: text(row.agent_key) ?? "unassigned", count: num(row.open_count) }));
  return {
    queryId: "idle_agents",
    params: plan.params,
    summary: counts.length === 0 ? "No idle agents." : describeCounts("idle", counts),
    rows: counts.map((row) => ({ label: row.agentKey, detail: `${row.count} untouched`, href: `/agents/${encodeURIComponent(row.agentKey)}` })),
  };
}

function evidence(row: Record<string, unknown>): AskEvidence {
  const identifier = text(row.identifier);
  return {
    label: identifier ?? String(row.id),
    detail: text(row.title) ?? "",
    href: identifier ? `/issues/${encodeURIComponent(identifier)}` : null,
  };
}

async function snapshot(sql: Sql, now: Date): Promise<InsightSnapshot> {
  const [syncRows, stale, blocked, idle, milestones] = await Promise.all([
    sql`SELECT last_error, github_status, updated_at FROM sync_state WHERE id = 1`,
    sql`SELECT id, identifier, title FROM issues
      WHERE deleted_at IS NULL AND archived_at IS NULL AND state_type = 'started'
        AND coalesce(state_name, '') NOT ILIKE '%review%'
        AND coalesce(updated_at, started_at) < now() - interval '7 days'
      ORDER BY updated_at ASC NULLS FIRST LIMIT 20`,
    sql`SELECT id, identifier, title FROM issues
      WHERE deleted_at IS NULL AND archived_at IS NULL AND blocked = true
        AND coalesce(state_type, '') NOT IN ('completed', 'canceled')
      ORDER BY updated_at DESC NULLS LAST LIMIT 20`,
    sql`SELECT agent_key, count(*)::int AS open_count FROM issues
      WHERE deleted_at IS NULL AND archived_at IS NULL AND state_type = 'started'
        AND coalesce(state_name, '') NOT ILIKE '%review%'
        AND agent_key IS NOT NULL AND agent_key <> ''
        AND coalesce(updated_at, started_at) < now() - interval '14 days'
      GROUP BY agent_key LIMIT 20`,
    sql`SELECT m.id, m.name, m.project_id, m.target_date
      FROM milestones m
      WHERE m.target_date IS NOT NULL AND m.target_date < ${now.toISOString().slice(0, 10)}
        AND EXISTS (
          SELECT 1 FROM issues i
          WHERE i.milestone_id = m.id AND i.deleted_at IS NULL AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
        )
      LIMIT 20`,
  ]);
  const sync = syncRows[0];
  return {
    now: now.toISOString(),
    syncError: text(sync?.last_error) != null,
    syncUpdatedAt: text(sync?.updated_at),
    githubStatus: text(sync?.github_status),
    stale: stale.map(brief),
    blocked: blocked.map(brief),
    idleAgents: idle.map((row) => ({ agentKey: text(row.agent_key) ?? "unassigned", openCount: num(row.open_count) })),
    overdueMilestones: milestones.map((row) => ({
      id: String(row.id),
      name: text(row.name),
      projectId: text(row.project_id),
      targetDate: text(row.target_date),
    })),
  };
}

function brief(row: Record<string, unknown>) {
  return { id: String(row.id), identifier: text(row.identifier), title: text(row.title) };
}

export async function evaluateNotifications(sql: Sql, now = new Date()): Promise<number> {
  const rules = await sql`SELECT id FROM notification_rules WHERE enabled = true`;
  const enabled = rules.map((row) => text(row.id) ?? "").filter(isNotificationRule);
  if (enabled.length === 0) return 0;
  const drafts = notificationDrafts(enabled, await snapshot(sql, now));
  let inserted = 0;
  for (const draft of drafts) {
    const rows = await sql`INSERT INTO notifications (id, rule_id, title, body, href)
      VALUES (${draft.fingerprint}, ${draft.ruleId}, ${draft.title}, ${draft.body}, ${draft.href})
      ON CONFLICT (id) DO NOTHING
      RETURNING id`;
    inserted += rows.length;
  }
  return inserted;
}

export interface NotificationListQuery {
  q?: string | null;
  state?: string;
  sort?: string;
  agent?: string | null;
  ruleId?: string | null;
  limit?: number;
}

export async function listNotifications(sql: Sql, query: NotificationListQuery = {}) {
  const state = query.state ?? "active";
  const stateSql = {
    unread: "AND read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())",
    read: "AND read_at IS NOT NULL AND archived_at IS NULL",
    archived: "AND archived_at IS NOT NULL",
    snoozed: "AND snoozed_until > now() AND archived_at IS NULL",
    starred: "AND starred_at IS NOT NULL AND archived_at IS NULL",
    pinned: "AND pinned_at IS NOT NULL AND archived_at IS NULL",
    all: "",
    active: "AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())",
  }[state] ?? "";
  const sortSql = query.sort === "oldest"
    ? "created_at ASC"
    : query.sort === "pinned_first"
      ? "(pinned_at IS NULL) ASC, (starred_at IS NULL) ASC, created_at DESC"
      : query.sort === "unread_first"
        ? "(read_at IS NOT NULL) ASC, (pinned_at IS NULL) ASC, created_at DESC"
        : "created_at DESC";
  const q = query.q ? `%${query.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const limit = Math.min(100, Math.max(1, query.limit ?? 50));
  const [rows, unread, rules] = await Promise.all([
    sql`SELECT id, rule_id, title, body, href, agent, created_at, read_at,
        snoozed_until, archived_at, starred_at, pinned_at, context
      FROM notifications
      WHERE (${q}::text IS NULL OR title ILIKE ${q} OR body ILIKE ${q} OR rule_id ILIKE ${q})
        AND (${query.agent ?? null}::text IS NULL OR agent = ${query.agent ?? null} OR agent IS NULL)
        AND (${query.ruleId ?? null}::text IS NULL OR rule_id = ${query.ruleId ?? null})
        ${sql.unsafe(stateSql)}
      ORDER BY ${sql.unsafe(sortSql)} LIMIT ${limit}`,
    sql`SELECT count(*)::int AS count FROM notifications
      WHERE read_at IS NULL AND archived_at IS NULL
        AND (snoozed_until IS NULL OR snoozed_until <= now())`,
    sql`SELECT id, enabled FROM notification_rules ORDER BY id`,
  ]);
  const known = new Map(rules.map((row) => [text(row.id), row.enabled === true]));
  return {
    unread: num(unread[0]?.count),
    notifications: rows.map((row) => ({
      id: String(row.id),
      ruleId: text(row.rule_id),
      title: text(row.title),
      body: text(row.body),
      href: text(row.href),
      agent: text(row.agent),
      createdAt: text(row.created_at),
      readAt: text(row.read_at),
      read: text(row.read_at) != null,
      snoozedUntil: text(row.snoozed_until),
      archivedAt: text(row.archived_at),
      starredAt: text(row.starred_at),
      pinnedAt: text(row.pinned_at),
      starred: text(row.starred_at) != null,
      pinned: text(row.pinned_at) != null,
      archived: text(row.archived_at) != null,
      context: row.context && typeof row.context === "object" && !Array.isArray(row.context)
        && Object.keys(row.context as Record<string, unknown>).length > 0
        ? row.context
        : null,
    })),
    rules: NOTIFICATION_RULES.map((rule) => ({ ...rule, enabled: known.get(rule.id) ?? false })),
  };
}

export async function markNotificationRead(sql: Sql, id: string | null): Promise<void> {
  if (id) {
    await sql`UPDATE notifications SET read_at = now() WHERE id = ${id} AND read_at IS NULL`;
    return;
  }
  await sql`UPDATE notifications SET read_at = now() WHERE read_at IS NULL`;
}

export async function setNotificationRule(sql: Sql, id: string, enabled: boolean): Promise<boolean> {
  if (!isNotificationRule(id)) return false;
  // Upsert: a known rule whose seed row is missing must not dead-end as
  // "unknown rule" (PRJ-617).
  const rows = await sql`INSERT INTO notification_rules (id, enabled, updated_at)
    VALUES (${id}, ${enabled}, now())
    ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()
    RETURNING id`;
  return rows.length > 0;
}

/** Enable the recommended starter set; returns the rule ids now on. Idempotent. */
export async function enableRecommendedNotificationRules(sql: Sql): Promise<string[]> {
  for (const id of RECOMMENDED_NOTIFICATION_RULE_IDS) {
    await setNotificationRule(sql, id, true);
  }
  return [...RECOMMENDED_NOTIFICATION_RULE_IDS];
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Sends the stored week only when WEEKLY_EMAIL_ENABLED is "true". At most once per week. */
export async function sendWeeklyEmail(env: Env, weekStart: string): Promise<{ sent: boolean; status: string }> {
  if (env.WEEKLY_EMAIL_ENABLED !== "true") return { sent: false, status: "disabled" };
  const apiKey = env.RESEND_API_KEY?.trim();
  const to = env.DIGEST_TO?.trim();
  const from = env.DIGEST_FROM?.trim();
  if (!apiKey || !to || !from || !env.DATABASE_URL) return { sent: false, status: "unconfigured" };
  if (!isMonday(weekStart)) return { sent: false, status: "bad-week" };
  const sql = getSql(env.DATABASE_URL);
  const claimed = await sql`INSERT INTO weekly_digest_sends (week_start, status)
    VALUES (${weekStart}::date, 'sending')
    ON CONFLICT (account_id, week_start) DO UPDATE SET status = 'sending', sent_at = now()
      WHERE weekly_digest_sends.status = 'failed'
    RETURNING week_start::text AS week_start`;
  if (claimed.length === 0) return { sent: false, status: "already-sent" };
  const view = await readDigest(sql, env, weekStart);
  if (!view) {
    await sql`UPDATE weekly_digest_sends SET status = 'failed' WHERE week_start = ${weekStart}::date`;
    return { sent: false, status: "missing" };
  }
  const narrative = view.narrative
    ? `AI-generated\n${view.narrative}\n\n`
    : "";
  const textBody = `${narrative}${view.structured}\n\nhttps://projects.humza.website/digests/${weekStart}`;
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#18181b;background:#ffffff;padding:16px;">
    ${view.narrative ? `<p style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#5e6ad2;">AI-generated</p><p>${escapeHtml(view.narrative)}</p>` : ""}
    <pre style="white-space:pre-wrap;font-family:inherit;font-size:14px;">${escapeHtml(view.structured)}</pre>
    <p><a href="https://projects.humza.website/digests/${weekStart}">Open the digest</a></p>
  </div>`;
  const sent = await postResend(apiKey, {
    from,
    to: to.split(",").map((part) => part.trim()).filter(Boolean),
    subject: `Weekly archive: ${weekStart}`,
    html,
    text: textBody,
  });
  if (!sent.ok) {
    await sql`UPDATE weekly_digest_sends SET status = 'failed', sent_at = now() WHERE week_start = ${weekStart}::date`;
    console.error("weekly email failed", publicError(sent.error));
    return { sent: false, status: "failed" };
  }
  const delivery = await confirmResend(apiKey, sent.id);
  const status = delivery.ok ? "sent" : "failed";
  await sql`UPDATE weekly_digest_sends
    SET status = ${status}, resend_email_id = ${sent.id}, delivery_status = ${delivery.status}, sent_at = now()
    WHERE week_start = ${weekStart}::date`;
  return { sent: delivery.ok, status: delivery.status };
}

export async function runInsightCron(cron: string, env: Env, now = new Date()): Promise<void> {
  if (!env.DATABASE_URL) return;
  const sql = getSql(env.DATABASE_URL);
  if (cron === "0 6 * * 1" || cron === "0 3 * * *") {
    const current = mondayOf(now);
    await storeWeek(sql, env, current, now);
    if (cron === "0 6 * * 1") {
      const previous = addDays(current, -7);
      await storeWeek(sql, env, previous, now);
      await sendWeeklyEmail(env, previous);
    }
  }
  await evaluateNotifications(sql, now);
}

export function digestParagraphFacts(model: DigestModel): Record<string, unknown> {
  return {
    date: model.date,
    totals: model.totals,
    projects: model.projects.slice(0, 8),
    agents: model.agents.slice(0, 12).map((agent) => ({
      name: agent.name,
      completed: agent.completed.length,
      created: agent.created.length,
      started: agent.started.length,
      comments: agent.comments.length,
      openInProgress: agent.openInProgress,
    })),
  };
}

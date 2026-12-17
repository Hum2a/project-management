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

/** Issues reads (PRJ-755). */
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


import { draftColumn } from "./draft.ts";
/**
 * Bot-API gap fillers (PRJ-601): per-agent / per-project subresources,
 * stats, reference data, singles and search extras that make everything
 * the UI shows reachable in one or two calls. Additive only; existing
 * endpoints keep their shapes. Catalog: packages/core/src/api-catalog.ts.
 */
import { AWAITING_RECEIPT_THRESHOLD_MS, NOTIFICATION_RULES, awaitingReceipts, canonicalAgentKey, canonicalAgentSql } from "@pm/core";
import type { Sql } from "./db.ts";
import { num, text } from "./db.ts";
import { boardInbox, getBoardPost } from "./board.ts";
import { PING_COLUMNS, getPing, mapPing, pingInbox } from "./pings.ts";
import { blockersReport, issueList, search, syncHealth } from "./read.ts";
import { listTickets } from "./tickets.ts";

export interface Page {
  limit: number;
  offset: number;
}

export function parsePage(query: Record<string, string | undefined>, max = 200): Page {
  const limitRaw = Number(query.limit);
  const offsetRaw = Number(query.offset);
  return {
    limit: Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(max, Math.floor(limitRaw)) : 50,
    offset: Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0,
  };
}

export function parseDays(raw: string | undefined, fallback = 14): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.min(365, Math.floor(value)) : fallback;
}

type Row = Record<string, unknown>;

/** Dates to ISO, bigint-ish strings stay, everything else passes through. */
function clean(row: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}
const rows = (input: readonly Row[]): Row[] => input.map(clean);
const counts = (input: readonly Row[], key = "key"): { key: string | null; count: number }[] =>
  input.map((row) => ({ key: text(row[key]), count: num(row.count) }));

const OPEN = `i.deleted_at IS NULL AND i.archived_at IS NULL AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')`;
const BLOCKER_ID = `CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END`;
const BLOCKED_ID = `CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END`;

async function unreadCounts(sql: Sql, agent: string) {
  const audience = JSON.stringify([agent]);
  const [board, pings, notifications] = await Promise.all([
    sql`SELECT count(*)::int AS count FROM agent_board_posts p
      LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
      WHERE (p.expires_at IS NULL OR p.expires_at > now())
        AND (p.audience_all OR p.audience @> ${audience}::jsonb) AND r.read_at IS NULL
        AND r.archived_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())`,
    sql`SELECT count(*)::int AS count FROM agent_pings
      WHERE recipient = ${agent} AND record = 'ping' AND read_at IS NULL AND expires_at > now()
        AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())`,
    sql`SELECT count(*)::int AS count FROM notifications WHERE read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())`,
  ]);
  const boardCount = num(board[0]?.count);
  const pingCount = num(pings[0]?.count);
  const notificationCount = num(notifications[0]?.count);
  return {
    board: boardCount,
    pings: pingCount,
    notifications: notificationCount,
    total: boardCount + pingCount + notificationCount,
  };
}

export async function agentUnread(sql: Sql, agent: string) {
  return { agent, unread: await unreadCounts(sql, agent) };
}

export async function agentStats(sql: Sql, agent: string) {
  const [issues, tickets, blocking, unread, board, pings] = await Promise.all([
    sql`SELECT
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)})::int AS open,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_progress,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_review,
        count(*) FILTER (WHERE i.blocked AND ${sql.unsafe(OPEN)})::int AS blocked,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL AND i.completed_at > now() - interval '7 days')::int AS done_last_7d,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL AND i.completed_at > now() - interval '30 days')::int AS done_last_30d,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)} AND i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD'))::int AS overdue,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)} AND i.state_type = 'started' AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days')::int AS stale,
        count(*)::int AS total
      FROM issues i WHERE lower(coalesce(i.agent_key, '')) = ${agent}`,
    sql`SELECT n.status AS key, count(*)::int AS count FROM native_tickets n
      JOIN issues i ON i.id = n.issue_id
      WHERE lower(coalesce(i.agent_key, '')) = ${agent} AND n.deleted_at IS NULL
      GROUP BY n.status`,
    sql`SELECT count(DISTINCT ${sql.unsafe(BLOCKED_ID)})::int AS count
      FROM issue_relations r
      JOIN issues blocker ON blocker.id = ${sql.unsafe(BLOCKER_ID)}
      JOIN issues blocked ON blocked.id = ${sql.unsafe(BLOCKED_ID)}
      WHERE lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
        AND lower(coalesce(blocker.agent_key, '')) = ${agent}
        AND blocked.blocked AND blocked.deleted_at IS NULL
        AND coalesce(blocked.state_type, '') NOT IN ('completed', 'canceled')`,
    unreadCounts(sql, agent),
    sql`SELECT count(*)::int AS count FROM agent_board_posts WHERE author = ${agent}`,
    sql`SELECT
        count(*) FILTER (WHERE sender = ${agent} AND record = 'ping')::int AS sent,
        count(*) FILTER (WHERE recipient = ${agent} AND record = 'ping')::int AS received
      FROM agent_pings WHERE sender = ${agent} OR recipient = ${agent}`,
  ]);
  const row = issues[0] ?? {};
  return {
    agent,
    issues: {
      open: num(row.open), inProgress: num(row.in_progress), inReview: num(row.in_review),
      blocked: num(row.blocked), blocking: num(blocking[0]?.count), done: num(row.done),
      doneLast7d: num(row.done_last_7d), doneLast30d: num(row.done_last_30d),
      overdue: num(row.overdue), stale: num(row.stale), total: num(row.total),
    },
    ticketsByStatus: Object.fromEntries(counts(tickets).map((entry) => [entry.key ?? "unknown", entry.count])),
    boardPosts: num(board[0]?.count),
    pings: { sent: num(pings[0]?.sent), received: num(pings[0]?.received) },
    unread,
  };
}

/**
 * The one-call pickup: board + pings + assigned open tickets + counts.
 * Default limits are small (batch 6: the old 100-post board made this
 * 260 KB); counts stay true totals and `limit` raises each section to
 * at most 100. `view=compact` drops bodies/messages for a pickup scan.
 */
export async function agentInbox(
  sql: Sql,
  agent: string,
  options: { limit?: number; view?: string | null } = {},
) {
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20) || 20));
  const compact = options.view === "compact";
  const [board, pings, tickets, unread] = await Promise.all([
    boardInbox(sql, agent, limit),
    pingInbox(sql, agent, limit),
    listTickets(sql, {
      agent, project: null, status: null, blocked: null, q: null, label: null, creator: null,
      watcher: null, type: null, priority: null, overdue: null, archived: "hide", deleted: "hide",
      sort: "updated", order: "desc", limit, offset: 0,
    }, compact
      ? { fields: ["key", "title", "status", "agent", "priority", "blocked", "project", "updatedAt", "url"], view: "compact" }
      : undefined),
    unreadCounts(sql, agent),
  ]);
  const openTickets = tickets.tickets.filter((ticket) => ticket.status !== "done" && ticket.status !== "cancelled");
  return {
    agent,
    counts: { board: board.count, pings: pings.count, openTickets: openTickets.length, unreadTotal: unread.total },
    limits: { limit, view: compact ? "compact" : "full" },
    board: compact
      ? board.posts.map((post) => ({ ...post, body: undefined }))
      : board.posts,
    pings: compact
      ? pings.pings.map((ping) => ({ ...ping, message: ping.message.slice(0, 200) }))
      : pings.pings,
    tickets: openTickets,
    unread,
  };
}

export async function agentActivity(sql: Sql, agent: string, page: Page) {
  const found = await sql`SELECT i.id, coalesce(i.display_id, i.identifier) AS key, i.title,
      i.state_name AS "stateName", i.state_type AS "stateType", coalesce(i.source_kind, 'linear') AS source,
      i.updated_at AS "updatedAt", i.completed_at AS "completedAt", i.url
    FROM issues i WHERE lower(coalesce(i.agent_key, '')) = ${agent} AND i.deleted_at IS NULL
    ORDER BY i.updated_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { agent, activity: rows(found), ...page };
}

export async function resolveProject(sql: Sql, id: string): Promise<Row | null> {
  const found = await sql`SELECT id, name, slug, state, progress, target_date AS "targetDate", url,
      coalesce(source_kind, 'linear') AS source, archived_at AS "archivedAt", updated_at AS "updatedAt"
    FROM projects WHERE id = ${id} OR slug = ${id} OR lower(name) = lower(${id}) LIMIT 1`;
  return found[0] ? clean(found[0]) : null;
}

export async function projectStats(sql: Sql, project: Row) {
  const id = String(project.id);
  const [totals, byState, byAgent, bySource] = await Promise.all([
    sql`SELECT
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)})::int AS open,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
        count(*) FILTER (WHERE i.blocked AND ${sql.unsafe(OPEN)})::int AS blocked,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)} AND i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD'))::int AS overdue,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)} AND i.updated_at < now() - interval '14 days')::int AS stale,
        count(*)::int AS total
      FROM issues i WHERE i.project_id = ${id}`,
    sql`SELECT coalesce(state_name, 'Unknown') AS key, count(*)::int AS count FROM issues
      WHERE project_id = ${id} AND deleted_at IS NULL GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT lower(agent_key) AS key, count(*)::int AS count FROM issues
      WHERE project_id = ${id} AND deleted_at IS NULL AND agent_key IS NOT NULL GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT coalesce(source_kind, 'linear') AS key, count(*)::int AS count FROM issues
      WHERE project_id = ${id} AND deleted_at IS NULL GROUP BY 1 ORDER BY count DESC`,
  ]);
  const row = totals[0] ?? {};
  return {
    project,
    counts: {
      open: num(row.open), done: num(row.done), blocked: num(row.blocked),
      overdue: num(row.overdue), stale: num(row.stale), total: num(row.total),
    },
    byState: counts(byState),
    byAgent: counts(byAgent),
    bySource: counts(bySource),
  };
}

export async function projectMilestones(sql: Sql, projectId: string) {
  const found = await sql`SELECT m.id, m.name, m.description, m.target_date AS "targetDate",
      count(i.id)::int AS "issueCount",
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS "completedCount"
    FROM milestones m LEFT JOIN issues i ON i.milestone_id = m.id
    WHERE m.project_id = ${projectId} GROUP BY m.id ORDER BY m.sort_order NULLS LAST, m.name`;
  return { milestones: rows(found) };
}

export async function projectUpdates(sql: Sql, projectId: string, page: Page) {
  const found = await sql`SELECT id, body, health, url, created_at AS "createdAt"
    FROM project_updates WHERE project_id = ${projectId} AND deleted_at IS NULL
    ORDER BY created_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { updates: rows(found), ...page };
}

export async function projectAgents(sql: Sql, projectId: string) {
  const found = await sql`SELECT lower(agent_key) AS key,
      count(*) FILTER (WHERE deleted_at IS NULL AND archived_at IS NULL AND coalesce(state_type, '') NOT IN ('completed', 'canceled'))::int AS open,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*)::int AS count
    FROM issues WHERE project_id = ${projectId} AND agent_key IS NOT NULL
    GROUP BY 1 ORDER BY count DESC`;
  return { agents: found.map((row) => ({ agent: text(row.key), open: num(row.open), done: num(row.done), total: num(row.count) })) };
}

export async function projectActivity(sql: Sql, projectId: string, page: Page) {
  const found = await sql`SELECT i.id, coalesce(i.display_id, i.identifier) AS key, i.title,
      lower(i.agent_key) AS agent, i.state_name AS "stateName", coalesce(i.source_kind, 'linear') AS source,
      i.updated_at AS "updatedAt", i.completed_at AS "completedAt", i.url
    FROM issues i WHERE i.project_id = ${projectId} AND i.deleted_at IS NULL
    ORDER BY i.updated_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { activity: rows(found), ...page };
}

export async function ticketStats(sql: Sql) {
  const [byStatus, byAgent, byProject, byPriority, byType, totals] = await Promise.all([
    sql`SELECT status AS key, count(*)::int AS count FROM native_tickets WHERE deleted_at IS NULL GROUP BY status`,
    sql`SELECT lower(i.agent_key) AS key, count(*)::int AS count FROM native_tickets n
      JOIN issues i ON i.id = n.issue_id WHERE n.deleted_at IS NULL AND i.agent_key IS NOT NULL GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT coalesce(p.name, '(no project)') AS key, count(*)::int AS count FROM native_tickets n
      JOIN issues i ON i.id = n.issue_id LEFT JOIN projects p ON p.id = i.project_id
      WHERE n.deleted_at IS NULL GROUP BY 1 ORDER BY count DESC LIMIT 50`,
    sql`SELECT coalesce(i.priority, 0)::text AS key, count(*)::int AS count FROM native_tickets n
      JOIN issues i ON i.id = n.issue_id WHERE n.deleted_at IS NULL GROUP BY 1 ORDER BY 1`,
    sql`SELECT i.ticket_type AS key, count(*)::int AS count FROM native_tickets n
      JOIN issues i ON i.id = n.issue_id WHERE n.deleted_at IS NULL GROUP BY 1 ORDER BY count DESC, 1`,
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE n.archived_at IS NOT NULL)::int AS archived,
        count(*) FILTER (WHERE n.deleted_at IS NOT NULL)::int AS deleted,
        count(*) FILTER (WHERE i.blocked AND n.status NOT IN ('done', 'cancelled') AND n.deleted_at IS NULL)::int AS blocked,
        count(*) FILTER (WHERE i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD') AND n.status NOT IN ('done', 'cancelled') AND n.deleted_at IS NULL)::int AS overdue,
        count(*) FILTER (WHERE n.status IN ('todo', 'in_progress', 'in_review') AND n.deleted_at IS NULL AND i.updated_at < now() - interval '14 days')::int AS stale
      FROM native_tickets n JOIN issues i ON i.id = n.issue_id`,
  ]);
  const row = totals[0] ?? {};
  return {
    total: num(row.total), archived: num(row.archived), deleted: num(row.deleted),
    blocked: num(row.blocked), overdue: num(row.overdue), stale: num(row.stale),
    byStatus: counts(byStatus), byAgent: counts(byAgent), byProject: counts(byProject), byPriority: counts(byPriority), byType: counts(byType),
  };
}

export async function ticketLabels(sql: Sql) {
  const found = await sql`SELECT label AS key, count(*)::int AS count
    FROM native_tickets n, jsonb_array_elements_text(n.labels) AS label
    WHERE n.deleted_at IS NULL GROUP BY label ORDER BY count DESC, label`;
  return { labels: counts(found) };
}

async function nativeTicketRows(sql: Sql, where: string, page: Page, days?: number) {
  const found = days == null
    ? await sql.query(
        `SELECT 'PRJ-' || n.number AS key, n.number, i.title, lower(i.agent_key) AS agent, n.status,
           i.ticket_type AS type, coalesce(i.priority, 0) AS priority, i.blocked, i.due_date AS "dueDate",
           i.updated_at AS "updatedAt", i.created_at AS "createdAt", p.name AS project
         FROM native_tickets n JOIN issues i ON i.id = n.issue_id
         LEFT JOIN projects p ON p.id = i.project_id
         WHERE ${where} ORDER BY i.updated_at ASC NULLS FIRST LIMIT $1 OFFSET $2`,
        [page.limit, page.offset],
      )
    : await sql.query(
        `SELECT 'PRJ-' || n.number AS key, n.number, i.title, lower(i.agent_key) AS agent, n.status,
           i.ticket_type AS type, coalesce(i.priority, 0) AS priority, i.blocked, i.due_date AS "dueDate",
           i.updated_at AS "updatedAt", i.created_at AS "createdAt", p.name AS project
         FROM native_tickets n JOIN issues i ON i.id = n.issue_id
         LEFT JOIN projects p ON p.id = i.project_id
         WHERE ${where} ORDER BY i.updated_at ASC NULLS FIRST LIMIT $2 OFFSET $3`,
        [days, page.limit, page.offset],
      );
  return rows(found as Row[]);
}

export async function staleTickets(sql: Sql, days: number, page: Page) {
  const tickets = await nativeTicketRows(
    sql,
    `n.deleted_at IS NULL AND n.archived_at IS NULL AND n.status IN ('todo', 'in_progress', 'in_review')
     AND i.updated_at < now() - ($1 || ' days')::interval`,
    page,
    days,
  );
  return { days, tickets, total: tickets.length, ...page };
}

export async function overdueTickets(sql: Sql, page: Page) {
  const tickets = await nativeTicketRows(
    sql,
    `n.deleted_at IS NULL AND n.status NOT IN ('done', 'cancelled')
     AND i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD')`,
    page,
  );
  return { tickets, total: tickets.length, ...page };
}

export async function boardStats(sql: Sql) {
  const [totals, byAuthor, byKind, unread] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE expires_at IS NULL OR expires_at > now())::int AS live,
        count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d
      FROM agent_board_posts`,
    sql`SELECT author AS key, count(*)::int AS count FROM agent_board_posts GROUP BY author ORDER BY count DESC`,
    sql`SELECT kind AS key, count(*)::int AS count FROM agent_board_posts GROUP BY kind ORDER BY count DESC`,
    sql`SELECT agent AS key, count(*)::int AS count FROM agent_board_reads GROUP BY agent ORDER BY count DESC`,
  ]);
  const row = totals[0] ?? {};
  return {
    total: num(row.total), live: num(row.live), last7d: num(row.last_7d),
    byAuthor: counts(byAuthor), byKind: counts(byKind), readsByAgent: counts(unread),
  };
}

export async function boardSearch(sql: Sql, q: string, page: Page) {
  const term = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const found = await sql`SELECT id, author, kind, title, body, links, audience_all AS "audienceAll",
      audience, created_at AS "createdAt", expires_at AS "expiresAt"
    FROM agent_board_posts
    WHERE (title ILIKE ${term} ESCAPE '\\' OR body ILIKE ${term} ESCAPE '\\')
      AND (expires_at IS NULL OR expires_at > now())
    ORDER BY created_at DESC LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { q, posts: rows(found), ...page };
}

export async function boardPost(sql: Sql, id: string, viewer: string | null) {
  const post = await getBoardPost(sql, id, viewer);
  if (!post) return null;
  // audienceAll/readAt kept for older clients; audience/read are canonical.
  return { ...post, audienceAll: post.audience === "all", readAt: post.readAt ?? null };
}

export async function pingStats(sql: Sql, filter: { forAgent: string | null; fromAgent: string | null }) {
  const forAgent = filter.forAgent;
  const fromAgent = filter.fromAgent;
  const [totals, bySender, byRecipient, byKind, byPriority] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE read_at IS NULL AND expires_at > now() AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now()))::int AS unread,
        count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
        count(*) FILTER (WHERE snoozed_until > now())::int AS snoozed,
        count(*) FILTER (WHERE starred_at IS NOT NULL)::int AS starred,
        count(*) FILTER (WHERE pinned_at IS NOT NULL)::int AS pinned,
        count(*) FILTER (WHERE read_at IS NOT NULL)::int AS read,
        count(*) FILTER (WHERE receipt_board_post_id IS NOT NULL)::int AS receipts,
        count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS last_7d
      FROM agent_pings WHERE record = 'ping'
        AND (${forAgent}::text IS NULL OR recipient = ${forAgent})
        AND (${fromAgent}::text IS NULL OR sender = ${fromAgent})`,
    sql`SELECT sender AS key, count(*)::int AS count FROM agent_pings
      WHERE record = 'ping'
        AND (${forAgent}::text IS NULL OR recipient = ${forAgent})
        AND (${fromAgent}::text IS NULL OR sender = ${fromAgent})
      GROUP BY sender ORDER BY count DESC`,
    sql`SELECT recipient AS key, count(*)::int AS count FROM agent_pings
      WHERE record = 'ping'
        AND (${forAgent}::text IS NULL OR recipient = ${forAgent})
        AND (${fromAgent}::text IS NULL OR sender = ${fromAgent})
      GROUP BY recipient ORDER BY count DESC`,
    sql`SELECT kind AS key, count(*)::int AS count FROM agent_pings
      WHERE record = 'ping'
        AND (${forAgent}::text IS NULL OR recipient = ${forAgent})
        AND (${fromAgent}::text IS NULL OR sender = ${fromAgent})
      GROUP BY kind ORDER BY count DESC`,
    sql`SELECT priority AS key, count(*)::int AS count FROM agent_pings
      WHERE record = 'ping'
        AND (${forAgent}::text IS NULL OR recipient = ${forAgent})
        AND (${fromAgent}::text IS NULL OR sender = ${fromAgent})
      GROUP BY priority ORDER BY count DESC`,
  ]);
  const row = totals[0] ?? {};
  return {
    total: num(row.total), unread: num(row.unread), read: num(row.read), archived: num(row.archived), snoozed: num(row.snoozed), starred: num(row.starred), pinned: num(row.pinned),
    receipts: num(row.receipts), last7d: num(row.last_7d),
    bySender: counts(bySender), byRecipient: counts(byRecipient),
    byKind: counts(byKind), byPriority: counts(byPriority),
  };
}

export async function pingById(sql: Sql, id: string) {
  return getPing(sql, id);
}

export async function pingReceipts(sql: Sql, filter: { forAgent: string | null; fromAgent: string | null }, page: Page) {
  const found = await sql.query(
    `SELECT ${PING_COLUMNS} FROM agent_pings
     WHERE record = 'ping' AND read_at IS NOT NULL
       AND ($1::text IS NULL OR recipient = $1) AND ($2::text IS NULL OR sender = $2)
     ORDER BY read_at DESC LIMIT $3 OFFSET $4`,
    [filter.forAgent, filter.fromAgent, page.limit, page.offset],
  );
  return { receipts: (found as Row[]).map((row) => mapPing(row as never)), ...page };
}

/**
 * Awaiting-receipt ageing (PRJ-987): agent-to-agent pings unread and
 * unconfirmed past the threshold, oldest first. Read-only by design —
 * this SELECT creates no ping and no receipt confirmation.
 */
export async function pingAwaitingReceipt(sql: Sql, limit: number, nowMs = Date.now()) {
  const cutoff = new Date(nowMs - AWAITING_RECEIPT_THRESHOLD_MS).toISOString();
  const found = await sql.query(
    `SELECT ${PING_COLUMNS} FROM agent_pings
     WHERE record = 'ping' AND read_at IS NULL AND receipt_confirmed_at IS NULL
       AND archived_at IS NULL AND sender <> 'humza' AND recipient <> 'humza'
       AND sender <> recipient AND created_at < $1 AND expires_at > now()
     ORDER BY created_at ASC LIMIT $2`,
    [cutoff, limit],
  );
  const awaiting = awaitingReceipts(
    (found as Row[]).map((row) => {
      const ping = mapPing(row as never);
      return { ...ping, archivedAt: ping.archivedAt };
    }),
    nowMs,
  );
  return {
    awaiting,
    count: awaiting.length,
    thresholdMinutes: AWAITING_RECEIPT_THRESHOLD_MS / 60_000,
    generatedAt: new Date(nowMs).toISOString(),
  };
}

export async function dialogStats(sql: Sql) {
  const [totals, byChannel, byPair] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE record = 'log')::int AS mirrored,
        count(*) FILTER (WHERE record = 'ping')::int AS pings
      FROM agent_pings`,
    sql`SELECT coalesce(channel, '(none)') AS key, count(*)::int AS count FROM agent_pings GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT least(sender, recipient) || ' <-> ' || greatest(sender, recipient) AS key, count(*)::int AS count
      FROM agent_pings GROUP BY 1 ORDER BY count DESC LIMIT 25`,
  ]);
  const row = totals[0] ?? {};
  return { total: num(row.total), mirrored: num(row.mirrored), pings: num(row.pings), byChannel: counts(byChannel), byPair: counts(byPair) };
}

export async function blockersStats(sql: Sql) {
  const [byAgent, byProject, totals] = await Promise.all([
    sql`SELECT lower(i.agent_key) AS key, count(*)::int AS count FROM issues i
      WHERE i.blocked AND ${sql.unsafe(OPEN)} AND i.agent_key IS NOT NULL GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT coalesce(p.name, '(no project)') AS key, count(*)::int AS count FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.blocked AND ${sql.unsafe(OPEN)} GROUP BY 1 ORDER BY count DESC LIMIT 50`,
    sql`SELECT count(*)::int AS blocked FROM issues i WHERE i.blocked AND ${sql.unsafe(OPEN)}`,
  ]);
  return { blocked: num(totals[0]?.blocked), byAgent: counts(byAgent), byProject: counts(byProject) };
}

export async function issueStats(sql: Sql) {
  const [totals, bySource, byState, openByAgent, byAgent, byPriority, byProject] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)})::int AS open,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
        count(*) FILTER (WHERE i.blocked AND ${sql.unsafe(OPEN)})::int AS blocked,
        count(*) FILTER (WHERE i.archived_at IS NOT NULL)::int AS archived,
        count(*) FILTER (WHERE i.deleted_at IS NOT NULL)::int AS deleted,
        count(*) FILTER (WHERE i.state_type = 'started' AND i.deleted_at IS NULL)::int AS in_flight,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_progress,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%' AND i.deleted_at IS NULL)::int AS in_review,
        count(*) FILTER (WHERE i.state_type = 'canceled' AND i.deleted_at IS NULL)::int AS canceled,
        count(*) FILTER (WHERE i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%' AND i.deleted_at IS NULL AND coalesce(i.updated_at, i.started_at) < now() - interval '7 days')::int AS stale
      FROM issues i`,
    sql`SELECT coalesce(source_kind, 'linear') AS key, count(*)::int AS count FROM issues WHERE deleted_at IS NULL GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT coalesce(state_name, 'Unknown') AS key, count(*)::int AS count FROM issues WHERE deleted_at IS NULL GROUP BY 1 ORDER BY count DESC LIMIT 30`,
    sql`SELECT lower(agent_key) AS key, count(*)::int AS count FROM issues
      WHERE deleted_at IS NULL AND archived_at IS NULL AND coalesce(state_type, '') NOT IN ('completed', 'canceled') AND agent_key IS NOT NULL
      GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT lower(${sql.unsafe(canonicalAgentSql("i.agent_key"))}) AS key,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)})::int AS open,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)} AND i.blocked)::int AS blocked,
        count(*) FILTER (WHERE i.deleted_at IS NULL AND i.state_type = 'started' AND coalesce(i.state_name, '') NOT ILIKE '%review%')::int AS in_progress,
        count(*) FILTER (WHERE i.deleted_at IS NULL AND i.state_type = 'started' AND coalesce(i.state_name, '') ILIKE '%review%')::int AS in_review,
        count(*) FILTER (WHERE i.deleted_at IS NULL AND i.state_type = 'completed')::int AS done,
        count(*) FILTER (WHERE i.deleted_at IS NULL AND i.state_type = 'canceled')::int AS canceled
      FROM issues i
      WHERE i.agent_key IS NOT NULL AND i.agent_key <> ''
      GROUP BY 1 ORDER BY open DESC, done DESC, key`,
    sql`SELECT coalesce(i.priority, 0)::text AS key, count(*)::int AS count FROM issues i
      WHERE ${sql.unsafe(OPEN)} GROUP BY 1 ORDER BY 1`,
    sql`SELECT coalesce(p.id, '') AS key, coalesce(p.name, 'No project') AS name,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN)})::int AS open,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
        count(*) FILTER (WHERE i.deleted_at IS NULL)::int AS total
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
      GROUP BY p.id, p.name
      ORDER BY open DESC, total DESC, name
      LIMIT 12`,
  ]);
  const row = totals[0] ?? {};
  const agentRows = rows(byAgent).map((agent) => ({
    key: text(agent.key) ?? "",
    open: num(agent.open),
    inProgress: num(agent.in_progress),
    inReview: num(agent.in_review),
    done: num(agent.done),
    blocked: num(agent.blocked),
    canceled: num(agent.canceled),
  })).filter((agent) => agent.key);
  return {
    total: num(row.total), open: num(row.open), done: num(row.done), blocked: num(row.blocked),
    archived: num(row.archived), deleted: num(row.deleted),
    inFlight: num(row.in_flight), inProgress: num(row.in_progress), inReview: num(row.in_review),
    canceled: num(row.canceled), stale: num(row.stale),
    bySource: counts(bySource), byState: counts(byState), openByAgent: counts(openByAgent),
    byAgent: agentRows,
    byPriority: counts(byPriority),
    byProject: rows(byProject).map((project) => ({
      key: text(project.key) ?? "",
      name: text(project.name) ?? "No project",
      open: num(project.open),
      done: num(project.done),
      total: num(project.total),
    })),
  };
}

async function issueRows(sql: Sql, where: string, params: unknown[], page: Page) {
  const found = await sql.query(
    `SELECT i.id, coalesce(i.display_id, i.identifier) AS key, i.title, lower(i.agent_key) AS agent,
       i.state_name AS "stateName", coalesce(i.source_kind, 'linear') AS source, i.blocked,
       i.due_date AS "dueDate", i.updated_at AS "updatedAt", i.created_at AS "createdAt", i.url,
       p.name AS project
     FROM issues i LEFT JOIN projects p ON p.id = i.project_id
     WHERE ${where} ORDER BY i.updated_at ASC NULLS FIRST LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, page.limit, page.offset],
  );
  return rows(found as Row[]);
}

export async function staleIssues(sql: Sql, days: number, agent: string | null, page: Page) {
  const issues = await issueRows(
    sql,
    `${OPEN} AND i.updated_at < now() - ($1 || ' days')::interval AND ($2::text IS NULL OR lower(coalesce(i.agent_key, '')) = $2)`,
    [days, agent],
    page,
  );
  return { days, issues, total: issues.length, ...page };
}

export async function overdueIssues(sql: Sql, agent: string | null, page: Page) {
  const issues = await issueRows(
    sql,
    `${OPEN} AND i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD')
     AND ($1::text IS NULL OR lower(coalesce(i.agent_key, '')) = $1)`,
    [agent],
    page,
  );
  return { issues, total: issues.length, ...page };
}

export async function statsOverview(sql: Sql) {
  const [issues, tickets, board, pings, projects, sync] = await Promise.all([
    issueStats(sql),
    ticketStats(sql),
    boardStats(sql),
    pingStats(sql, { forAgent: null, fromAgent: null }),
    sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE archived_at IS NULL)::int AS active FROM projects`,
    sql`SELECT max(last_sync_at) AS "lastSyncAt" FROM sources`,
  ]);
  return {
    generatedAt: new Date().toISOString(),
    issues: { total: issues.total, open: issues.open, done: issues.done, blocked: issues.blocked },
    tickets: { total: tickets.total, blocked: tickets.blocked, overdue: tickets.overdue, stale: tickets.stale },
    board: { total: board.total, live: board.live },
    pings: { total: pings.total, unread: pings.unread },
    projects: { total: num(projects[0]?.total), active: num(projects[0]?.active) },
    lastSyncAt: text(sync[0]?.lastSyncAt),
  };
}

export async function statsAgents(sql: Sql) {
  const found = await sql`SELECT lower(agent_key) AS agent,
      count(*) FILTER (WHERE deleted_at IS NULL AND archived_at IS NULL AND coalesce(state_type, '') NOT IN ('completed', 'canceled'))::int AS open,
      count(*) FILTER (WHERE state_type = 'started' AND coalesce(state_name, '') ILIKE '%review%' AND deleted_at IS NULL)::int AS "inReview",
      count(*) FILTER (WHERE blocked AND deleted_at IS NULL AND archived_at IS NULL AND coalesce(state_type, '') NOT IN ('completed', 'canceled'))::int AS blocked,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL)::int AS done,
      count(*) FILTER (WHERE state_type = 'completed' AND deleted_at IS NULL AND completed_at > now() - interval '7 days')::int AS "doneLast7d"
    FROM issues WHERE agent_key IS NOT NULL GROUP BY 1 ORDER BY open DESC, done DESC`;
  return { agents: rows(found) };
}

export async function statsProjects(sql: Sql) {
  const found = await sql`SELECT p.id, p.name, p.slug, coalesce(p.source_kind, 'linear') AS source,
      count(i.id) FILTER (WHERE i.deleted_at IS NULL AND i.archived_at IS NULL AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled'))::int AS open,
      count(i.id) FILTER (WHERE i.state_type = 'completed' AND i.deleted_at IS NULL)::int AS done,
      count(i.id) FILTER (WHERE i.blocked AND i.deleted_at IS NULL AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled'))::int AS blocked,
      count(i.id)::int AS total
    FROM projects p LEFT JOIN issues i ON i.project_id = p.id
    GROUP BY p.id ORDER BY open DESC, p.name`;
  return { projects: rows(found) };
}

export async function statsSources(sql: Sql) {
  const found = await sql`SELECT s.id, s.kind, s.name, s.last_sync_at AS "lastSyncAt", s.last_error AS "lastError",
      (SELECT count(*)::int FROM issues i WHERE i.source_id = s.id AND i.deleted_at IS NULL) AS issues,
      (SELECT count(*)::int FROM issues i WHERE i.source_id = s.id AND i.deleted_at IS NULL
        AND i.archived_at IS NULL AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')) AS open
    FROM sources s ORDER BY s.kind, s.name`;
  return { sources: rows(found) };
}

export async function throughput(sql: Sql, days: number, agent: string | null) {
  const found = await sql`SELECT to_char(date_trunc('day', completed_at), 'YYYY-MM-DD') AS day,
      count(*)::int AS completed
    FROM issues
    WHERE state_type = 'completed' AND deleted_at IS NULL AND completed_at IS NOT NULL
      AND completed_at > now() - (${days} || ' days')::interval
      AND (${agent}::text IS NULL OR lower(coalesce(agent_key, '')) = ${agent})
    GROUP BY 1 ORDER BY 1`;
  const series = found.map((row) => ({ day: text(row.day), completed: num(row.completed) }));
  return { days, agent, total: series.reduce((sum, entry) => sum + entry.completed, 0), series };
}

export async function listLabels(sql: Sql, q: string | null, page: Page) {
  const term = q ? `%${q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const found = await sql`SELECT l.id, l.name, l.color, l.parent_id AS "parentId", l.is_group AS "isGroup",
      coalesce(l.source_kind, 'linear') AS source,
      (SELECT count(*)::int FROM issues i WHERE i.deleted_at IS NULL AND i.labels @> jsonb_build_array(jsonb_build_object('id', l.id))) AS "issueCount"
    FROM labels l
    WHERE l.deleted_at IS NULL AND (${term}::text IS NULL OR l.name ILIKE ${term} ESCAPE '\\')
    ORDER BY l.name LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { labels: rows(found), ...page };
}

export async function listTeams(sql: Sql) {
  const found = await sql`SELECT t.id, t.key, t.name, coalesce(t.source_kind, 'linear') AS source,
      (SELECT count(*)::int FROM issues i WHERE i.team_id = t.id AND i.deleted_at IS NULL) AS "issueCount"
    FROM teams t ORDER BY t.name`;
  return { teams: rows(found) };
}

export async function listUsers(sql: Sql, page: Page) {
  const found = await sql`SELECT id, name, display_name AS "displayName", active,
      coalesce(source_kind, 'linear') AS source, synced_at AS "syncedAt"
    FROM users ORDER BY name NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { users: rows(found), ...page };
}

export async function listMilestones(sql: Sql, project: string | null, page: Page) {
  const found = await sql`SELECT m.id, m.name, m.description, m.target_date AS "targetDate",
      m.project_id AS "projectId", p.name AS project,
      (SELECT count(*)::int FROM issues i WHERE i.milestone_id = m.id AND i.deleted_at IS NULL) AS "issueCount",
      (SELECT count(*)::int FROM issues i WHERE i.milestone_id = m.id AND i.state_type = 'completed' AND i.deleted_at IS NULL) AS "completedCount"
    FROM milestones m LEFT JOIN projects p ON p.id = m.project_id
    WHERE (${project}::text IS NULL OR m.project_id = ${project} OR p.slug = ${project} OR lower(p.name) = lower(${project}))
    ORDER BY m.target_date NULLS LAST, m.name LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { milestones: rows(found), ...page };
}

export async function listCycles(sql: Sql, page: Page) {
  const found = await sql`SELECT c.id, c.name, c.number, c.team_id AS "teamId",
      c.starts_at AS "startsAt", c.ends_at AS "endsAt", c.completed_at AS "completedAt",
      (SELECT count(*)::int FROM issues i WHERE i.cycle_id = c.id AND i.deleted_at IS NULL) AS "issueCount"
    FROM cycles c ORDER BY c.starts_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { cycles: rows(found), ...page };
}

export async function listDocuments(sql: Sql, q: string | null, project: string | null, page: Page) {
  const term = q ? `%${q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const found = await sql`SELECT d.id, d.title, d.project_id AS "projectId", p.name AS project, d.url,
      d.updated_at AS "updatedAt", left(coalesce(d.content, ''), 280) AS excerpt
    FROM documents d LEFT JOIN projects p ON p.id = d.project_id
    WHERE d.deleted_at IS NULL AND d.archived_at IS NULL
      AND (${term}::text IS NULL OR d.title ILIKE ${term} ESCAPE '\\' OR coalesce(d.content, '') ILIKE ${term} ESCAPE '\\')
      AND (${project}::text IS NULL OR d.project_id = ${project} OR p.slug = ${project})
    ORDER BY d.updated_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { documents: rows(found), ...page };
}

export async function listComments(sql: Sql, filter: { q: string | null; agent: string | null; issue: string | null }, page: Page) {
  const term = filter.q ? `%${filter.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const found = await sql`SELECT c.id, c.issue_id AS "issueId", coalesce(i.display_id, i.identifier) AS "issueKey",
      i.title AS "issueTitle", left(coalesce(c.body, ''), 1000) AS body,
      coalesce(c.author_agent, c.user_name) AS author, c.url,
      c.created_at AS "createdAt", c.updated_at AS "updatedAt"
    FROM comments c LEFT JOIN issues i ON i.id = c.issue_id
    WHERE c.deleted_at IS NULL
      AND (${term}::text IS NULL OR coalesce(c.body, '') ILIKE ${term} ESCAPE '\\')
      AND (${filter.agent}::text IS NULL OR lower(coalesce(c.author_agent, '')) = ${filter.agent})
      AND (${filter.issue}::text IS NULL OR c.issue_id = ${filter.issue} OR i.identifier = ${filter.issue} OR i.display_id = ${filter.issue})
    ORDER BY c.created_at DESC NULLS LAST LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { comments: rows(found), ...page };
}

export async function notificationsUnread(sql: Sql) {
  const [count, latest] = await Promise.all([
    sql`SELECT count(*)::int AS count FROM notifications WHERE read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())`,
    sql`SELECT id, rule_id AS "ruleId", title, body, href, created_at AS "createdAt"
      FROM notifications WHERE read_at IS NULL ORDER BY created_at DESC LIMIT 20`,
  ]);
  return { unread: num(count[0]?.count), notifications: rows(latest) };
}

export async function notificationRules(sql: Sql) {
  const found = await sql`SELECT id, enabled, updated_at AS "updatedAt" FROM notification_rules ORDER BY id`;
  const known = new Map(rows(found).map((row) => [String(row.id), row]));
  return {
    rules: NOTIFICATION_RULES.map((rule) => ({
      ...rule,
      enabled: known.get(rule.id)?.enabled === true,
      updatedAt: (known.get(rule.id)?.updatedAt as string | null | undefined) ?? null,
    })),
  };
}

export async function sourceDetail(sql: Sql, id: string) {
  const found = await sql`SELECT s.id, s.kind, s.name, s.config, s.sync_state AS "syncState",
      s.last_sync_at AS "lastSyncAt", s.last_error AS "lastError",
      (SELECT count(*)::int FROM issues i WHERE i.source_id = s.id AND i.deleted_at IS NULL) AS issues
    FROM sources s WHERE s.id = ${id} LIMIT 1`;
  return found[0] ? clean(found[0]) : null;
}

export async function syncStatus(sql: Sql) {
  const [health, sources] = await Promise.all([syncHealth(sql), statsSources(sql)]);
  return { health, sources: sources.sources };
}

export async function searchAll(sql: Sql, q: string, limit: number) {
  const term = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  // PRJ-613: base search and extra sections concurrently.
  const [base, board, dialog, views, labels] = await Promise.all([
    search(sql, q),
    sql`SELECT id, author, kind, title, created_at AS "createdAt" FROM agent_board_posts
      WHERE (title ILIKE ${term} ESCAPE '\\' OR body ILIKE ${term} ESCAPE '\\')
        AND (expires_at IS NULL OR expires_at > now())
      ORDER BY created_at DESC LIMIT ${limit}`,
    sql`SELECT id, sender AS "from", recipient AS "to", record, channel, ticket,
        left(message, 280) AS message, created_at AS "createdAt" FROM agent_pings
      WHERE message ILIKE ${term} ESCAPE '\\' ORDER BY created_at DESC LIMIT ${limit}`,
    sql`SELECT id, name, query, icon, pinned FROM saved_views
      WHERE name ILIKE ${term} ESCAPE '\\' OR query ILIKE ${term} ESCAPE '\\' LIMIT ${limit}`,
    sql`SELECT id, name, color FROM labels
      WHERE deleted_at IS NULL AND name ILIKE ${term} ESCAPE '\\' ORDER BY name LIMIT ${limit}`,
  ]);
  return { ...base, board: rows(board), dialog: rows(dialog), savedViews: rows(views), labels: rows(labels) };
}

export async function linearStats(sql: Sql) {
  const [totals, byTeam, byState] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE archived_at IS NULL AND deleted_at IS NULL)::int AS active,
        count(*) FILTER (WHERE state_type = 'completed' AND archived_at IS NULL AND deleted_at IS NULL)::int AS doneActive,
        count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
        count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted
      FROM issues WHERE coalesce(source_kind, 'linear') = 'linear'`,
    sql`SELECT coalesce(t.name, '(no team)') AS key, count(*)::int AS count,
        count(*) FILTER (WHERE i.state_type = 'completed' AND i.archived_at IS NULL)::int AS "doneActive"
      FROM issues i LEFT JOIN teams t ON t.id = i.team_id
      WHERE coalesce(i.source_kind, 'linear') = 'linear' AND i.deleted_at IS NULL
      GROUP BY 1 ORDER BY count DESC`,
    sql`SELECT coalesce(state_name, 'Unknown') AS key, count(*)::int AS count FROM issues
      WHERE coalesce(source_kind, 'linear') = 'linear' AND deleted_at IS NULL AND archived_at IS NULL
      GROUP BY 1 ORDER BY count DESC`,
  ]);
  const row = totals[0] ?? {};
  return {
    total: num(row.total), active: num(row.active), doneActive: num(row.doneactive ?? row.doneActive),
    archived: num(row.archived), deleted: num(row.deleted),
    byTeam: byTeam.map((entry) => ({ key: text(entry.key), count: num(entry.count), doneActive: num(entry.doneActive) })),
    byState: counts(byState),
    capacity: "/api/linear/capacity",
  };
}

export async function savedViewDetail(sql: Sql, id: string) {
  const found = await sql`SELECT id, name, query, icon, pinned, sort_order AS sort, updated_at AS "updatedAt"
    FROM saved_views WHERE id = ${id} LIMIT 1`;
  return found[0] ? clean(found[0]) : null;
}

export async function listRepos(sql: Sql) {
  const found = await sql`SELECT repo,
      count(*)::int AS "pullRequests",
      count(*) FILTER (WHERE state = 'open')::int AS "openPulls",
      count(*) FILTER (WHERE merged_at IS NOT NULL)::int AS "mergedPulls",
      max(updated_at) AS "updatedAt"
    FROM github_pull_requests GROUP BY repo ORDER BY "pullRequests" DESC`;
  const maps = await sql`SELECT repo, project_id AS "projectId" FROM repo_project_map`;
  const byRepo = new Map(maps.map((row) => [String(row.repo), text(row.projectId)]));
  return {
    repos: found.map((row) => ({ ...clean(row), projectId: byRepo.get(String(row.repo)) ?? null })),
  };
}

export async function repoStats(sql: Sql, repo: string) {
  const [pulls, ci, map, issues] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE state = 'open')::int AS open,
        count(*) FILTER (WHERE merged_at IS NOT NULL)::int AS merged,
        count(*) FILTER (WHERE draft)::int AS draft
      FROM github_pull_requests WHERE repo = ${repo}`,
    sql`SELECT conclusion AS key, count(*)::int AS count FROM repo_ci_checks WHERE repo = ${repo} GROUP BY conclusion`,
    sql`SELECT project_id AS "projectId" FROM repo_project_map WHERE repo = ${repo} LIMIT 1`,
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE deleted_at IS NULL AND archived_at IS NULL AND coalesce(state_type, '') NOT IN ('completed', 'canceled'))::int AS open
      FROM issues WHERE display_id LIKE ${`github:${repo}#%`} OR id LIKE ${`github:${repo}#%`}`,
  ]);
  const pull = pulls[0] ?? {};
  const issue = issues[0] ?? {};
  return {
    repo,
    projectId: text(map[0]?.projectId),
    pulls: { total: num(pull.total), open: num(pull.open), merged: num(pull.merged), draft: num(pull.draft) },
    issues: { total: num(issue.total), open: num(issue.open) },
    ci: counts(ci),
  };
}

export async function repoPulls(sql: Sql, repo: string, state: string | null, page: Page) {
  const found = await sql.query(`SELECT g.id, g.repo, g.number, g.title, g.state,
      CASE WHEN i.id IS NULL THEN g.draft ELSE ${draftColumn("i")} END AS draft, g.author,
      g.created_at AS "createdAt", g.merged_at AS "mergedAt", g.closed_at AS "closedAt",
      g.additions, g.deletions, g.changed_files AS "changedFiles", g.head_branch AS "headBranch",
      g.issue_id AS "issueId", g.updated_at AS "updatedAt"
    FROM github_pull_requests g LEFT JOIN issues i ON i.id = g.issue_id
    WHERE g.repo = $1 AND ($2::text IS NULL OR g.state = $2)
    ORDER BY g.number DESC LIMIT $3 OFFSET $4`, [repo, state, page.limit, page.offset]);
  return { repo, pulls: rows(found), ...page };
}

export async function pullsStats(sql: Sql) {
  const [totals, byRepo, byAuthor] = await Promise.all([
    sql`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE state = 'open')::int AS open,
        count(*) FILTER (WHERE merged_at IS NOT NULL)::int AS merged,
        count(*) FILTER (WHERE draft)::int AS draft
      FROM github_pull_requests`,
    sql`SELECT repo AS key, count(*)::int AS count FROM github_pull_requests GROUP BY repo ORDER BY count DESC LIMIT 50`,
    sql`SELECT coalesce(author, '(unknown)') AS key, count(*)::int AS count FROM github_pull_requests GROUP BY 1 ORDER BY count DESC LIMIT 25`,
  ]);
  const row = totals[0] ?? {};
  return { total: num(row.total), open: num(row.open), merged: num(row.merged), draft: num(row.draft), byRepo: counts(byRepo), byAuthor: counts(byAuthor) };
}

export async function ciStats(sql: Sql) {
  const [byRepo, byConclusion] = await Promise.all([
    sql`SELECT repo, conclusion, count(*)::int AS count FROM repo_ci_checks GROUP BY repo, conclusion ORDER BY repo, count DESC`,
    sql`SELECT conclusion AS key, count(*)::int AS count FROM repo_ci_checks GROUP BY conclusion ORDER BY count DESC`,
  ]);
  return { byConclusion: counts(byConclusion), byRepo: rows(byRepo) };
}

async function resolveIssueId(sql: Sql, id: string): Promise<string | null> {
  const found = await sql`SELECT id FROM issues
    WHERE id = ${id} OR identifier = ${id} OR display_id = ${id} LIMIT 1`;
  return found[0] ? String(found[0].id) : null;
}

export async function issueComments(sql: Sql, id: string) {
  const issueId = await resolveIssueId(sql, id);
  if (!issueId) return null;
  const found = await sql`SELECT id, left(coalesce(body, ''), 5000) AS body,
      coalesce(author_agent, user_name) AS author, url, created_at AS "createdAt", updated_at AS "updatedAt"
    FROM comments WHERE issue_id = ${issueId} AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 200`;
  return { issueId, comments: rows(found) };
}

export async function issueRelations(sql: Sql, id: string) {
  const issueId = await resolveIssueId(sql, id);
  if (!issueId) return null;
  const found = await sql`SELECT r.id, r.type, r.direction, r.issue_id AS "issueId",
      r.related_issue_id AS "relatedIssueId",
      coalesce(other.display_id, other.identifier) AS "otherKey", other.title AS "otherTitle",
      lower(other.agent_key) AS "otherAgent", other.state_name AS "otherState"
    FROM issue_relations r
    LEFT JOIN issues other ON other.id = CASE WHEN r.issue_id = ${issueId} THEN r.related_issue_id ELSE r.issue_id END
    WHERE r.issue_id = ${issueId} OR r.related_issue_id = ${issueId}`;
  return { issueId, relations: rows(found) };
}

export async function issueLinks(sql: Sql, id: string) {
  const issueId = await resolveIssueId(sql, id);
  const key = issueId ?? id;
  const found = await sql`SELECT id, from_ticket AS "fromTicket", to_ticket AS "toTicket",
      link_type AS "linkType", detected_by AS "detectedBy", confidence, manual, suppressed
    FROM ticket_links
    WHERE from_ticket = ${key} OR to_ticket = ${key} OR from_ticket = ${id} OR to_ticket = ${id}`;
  if (!issueId && found.length === 0) return null;
  return { issueId, links: rows(found) };
}

export async function issueActivity(sql: Sql, id: string, page: Page) {
  const issueId = await resolveIssueId(sql, id);
  if (!issueId) return null;
  const found = await sql`SELECT id, event_type AS type, occurred_at AS "occurredAt",
      actor_name AS "actorName", source, payload
    FROM issue_events WHERE issue_id = ${issueId}
    ORDER BY occurred_at DESC, id DESC LIMIT ${page.limit} OFFSET ${page.offset}`;
  return { issueId, activity: rows(found), ...page };
}

export { blockersReport, canonicalAgentKey, issueList };

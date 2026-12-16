import {
  CHANGES_LIMITS,
  classifyChange,
  pageChanges,
  type ChangeItem,
  type ChangesQuery,
} from "@pm/core";
import { text, type Sql } from "./db.ts";

/**
 * Incremental changes feed (PRJ-630).
 *
 * One UNION ALL over native tickets, unified issues, comments, board posts
 * and pings. Each branch yields the same compact columns and a
 * `changed_at` = the latest of created/updated/deleted (soft deletes stay
 * visible as `deleted` items; hard-purged rows are simply gone). The outer
 * query applies the monotonic (changed_at, change_id) cursor, so polling
 * with `nextCursor` returns only newer changes in a stable order.
 *
 * Scope: the global feed takes optional agent/project filters; the
 * agent-scoped feed (`scopedAgent`) narrows to assigned/watched/created
 * tickets, the agent's issues, comments on those or mentioning the agent,
 * board posts addressed to the agent (not their own) and pings to them.
 */

export interface ChangesOptions {
  query: ChangesQuery;
  /** Agent-scoped feed owner; null for the global feed. */
  scopedAgent: string | null;
}

const COLUMNS =
  "change_id, type, entity_id, key, title, status, agent, project_id, changed_at, created_at, updated_at, deleted_at, url, extra";

export async function listChanges(sql: Sql, options: ChangesOptions) {
  const { query, scopedAgent } = options;
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  const at = bind(query.cursor.at);
  const agent = scopedAgent ?? query.agent;
  const branches: string[] = [];

  const projectJoin = "LEFT JOIN projects p ON p.id = i.project_id";
  const projectFilter = (issueAlias: string) => {
    if (!query.project) return "";
    const slot = bind(query.project);
    return `AND (${issueAlias}.project_id = ${slot} OR lower(coalesce(p.slug, '')) = lower(${slot}) OR lower(coalesce(p.name, '')) = lower(${slot}))`;
  };

  if (query.types.includes("tickets")) {
    const changed = "GREATEST(i.created_at, i.updated_at, i.deleted_at, i.archived_at, n.updated_at)";
    let scope = "";
    if (scopedAgent) {
      const slot = bind(scopedAgent);
      scope = `AND (lower(coalesce(i.agent_key, '')) = ${slot} OR n.creator_agent = ${slot} OR n.watchers @> ${bind(JSON.stringify([scopedAgent]))}::jsonb)`;
    } else if (agent) {
      scope = `AND lower(coalesce(i.agent_key, '')) = ${bind(agent)}`;
    }
    branches.push(`
      SELECT 'ticket:' || i.id AS change_id, 'tickets' AS type, i.id AS entity_id,
        'PRJ-' || n.number AS key, i.title, n.status, i.agent_key AS agent,
        i.project_id, ${changed} AS changed_at, i.created_at, i.updated_at,
        i.deleted_at, i.url,
        jsonb_build_object('blocked', i.blocked, 'priority', i.priority,
          'archived', i.archived_at IS NOT NULL, 'creator', n.creator_agent) AS extra
      FROM native_tickets n JOIN issues i ON i.id = n.issue_id ${projectJoin}
      WHERE ${changed} >= ${at}::timestamptz ${scope} ${projectFilter("i")}`);
  }

  if (query.types.includes("issues")) {
    const changed = "GREATEST(i.created_at, i.updated_at, i.deleted_at, i.archived_at)";
    const scope = agent ? `AND lower(coalesce(i.agent_key, '')) = ${bind(agent)}` : "";
    branches.push(`
      SELECT 'issue:' || i.id, 'issues', i.id,
        coalesce(i.display_id, i.identifier), i.title,
        coalesce(i.state_name, i.state_type), i.agent_key,
        i.project_id, ${changed}, i.created_at, i.updated_at,
        i.deleted_at, i.url,
        jsonb_build_object('source', coalesce(i.source_kind, 'linear'),
          'blocked', i.blocked, 'priority', i.priority,
          'archived', i.archived_at IS NOT NULL)
      FROM issues i ${projectJoin}
      WHERE coalesce(i.source_kind, 'linear') <> 'projects'
        AND ${changed} >= ${at}::timestamptz ${scope} ${projectFilter("i")}`);
  }

  if (query.types.includes("comments")) {
    const changed = "GREATEST(c.created_at, c.updated_at, c.deleted_at)";
    let scope = "";
    if (scopedAgent) {
      const slot = bind(scopedAgent);
      scope = `AND (lower(coalesce(i.agent_key, '')) = ${slot}
        OR EXISTS (SELECT 1 FROM native_tickets n WHERE n.issue_id = c.issue_id
             AND (n.creator_agent = ${slot} OR n.watchers @> ${bind(JSON.stringify([scopedAgent]))}::jsonb))
        OR c.body ~* ('@' || ${slot} || '([^A-Za-z0-9-]|$)'))`;
    } else if (agent) {
      const slot = bind(agent);
      scope = `AND (c.author_agent = ${slot} OR lower(coalesce(i.agent_key, '')) = ${slot})`;
    }
    branches.push(`
      SELECT 'comment:' || c.id, 'comments', c.id,
        coalesce(i.display_id, i.identifier), i.title,
        i.state_name, c.author_agent,
        i.project_id, ${changed}, c.created_at, c.updated_at,
        c.deleted_at, c.url,
        jsonb_build_object('issueId', c.issue_id,
          'snippet', left(coalesce(c.body, ''), 160),
          'authorName', c.user_name)
      FROM comments c LEFT JOIN issues i ON i.id = c.issue_id ${projectJoin}
      WHERE ${changed} >= ${at}::timestamptz ${scope} ${projectFilter("i")}`);
  }

  if (query.types.includes("board") && !query.project) {
    let scope = "";
    if (scopedAgent) {
      const slot = bind(scopedAgent);
      scope = `AND b.author <> ${slot} AND (b.audience_all OR b.audience @> ${bind(JSON.stringify([scopedAgent]))}::jsonb)`;
    } else if (agent) {
      const slot = bind(agent);
      scope = `AND (b.author = ${slot} OR b.audience_all OR b.audience @> ${bind(JSON.stringify([agent]))}::jsonb)`;
    }
    branches.push(`
      SELECT 'board:' || b.id, 'board', b.id,
        NULL, b.title, b.kind, b.author,
        NULL, b.created_at, b.created_at, NULL,
        NULL, NULL,
        jsonb_build_object('audienceAll', b.audience_all, 'audience', b.audience,
          'expiresAt', b.expires_at)
      FROM agent_board_posts b
      WHERE b.created_at >= ${at}::timestamptz ${scope}`);
  }

  if (query.types.includes("pings") && !query.project) {
    const changed = "GREATEST(g.created_at, g.read_at)";
    let scope = "";
    if (scopedAgent) {
      scope = `AND g.recipient = ${bind(scopedAgent)}`;
    } else if (agent) {
      const slot = bind(agent);
      scope = `AND (g.sender = ${slot} OR g.recipient = ${slot})`;
    }
    branches.push(`
      SELECT 'ping:' || g.id, 'pings', g.id,
        g.ticket, left(g.message, 160), g.kind, g.recipient,
        NULL, ${changed}, g.created_at, g.read_at,
        NULL, NULL,
        jsonb_build_object('sender', g.sender, 'priority', g.priority,
          'readAt', g.read_at, 'ticket', g.ticket)
      FROM agent_pings g
      WHERE ${changed} >= ${at}::timestamptz ${scope}`);
  }

  const cursorId = bind(query.cursor.id);
  const rows = branches.length
    ? await sql.query(
        `SELECT ${COLUMNS} FROM (${branches.join("\nUNION ALL\n")}) feed
         WHERE changed_at IS NOT NULL
           AND (changed_at, change_id) > (${at}::timestamptz, ${cursorId})
         ORDER BY changed_at ASC, change_id ASC
         LIMIT ${query.limit + 1}`,
        params,
      )
    : [];

  const items = rows.map(mapChange);
  const page = pageChanges(items, query.limit, query.cursor);
  return {
    changes: page.changes,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    since: query.cursor.at,
    types: query.types,
    agent,
    project: query.project,
    limit: query.limit,
    pollAfterSeconds: CHANGES_LIMITS.pollAfterSeconds,
  };
}

function fetchPath(
  item: Pick<ChangeItem, "type" | "entityId" | "key" | "agent">,
  extra: Record<string, unknown>,
): string | null {
  switch (item.type) {
    case "tickets":
      return item.key ? `/api/tickets/${item.key}` : null;
    case "issues":
      return `/api/issues/${encodeURIComponent(item.entityId)}`;
    case "comments": {
      if (item.key?.startsWith("PRJ-")) return `/api/tickets/${item.key}/comments`;
      const issueId = typeof extra.issueId === "string" ? extra.issueId : null;
      return issueId ? `/api/issues/${encodeURIComponent(issueId)}/comments` : null;
    }
    case "board":
      return `/api/board/${encodeURIComponent(item.entityId)}`;
    case "pings":
      return item.agent ? `/api/pings/inbox?for=${encodeURIComponent(item.agent)}` : "/api/pings";
  }
}

function mapChange(row: Record<string, unknown>): ChangeItem {
  const createdAt = text(row.created_at);
  const updatedAt = text(row.updated_at);
  const deletedAt = text(row.deleted_at);
  const changedAt = text(row.changed_at) ?? new Date(0).toISOString();
  const base = {
    id: String(row.change_id),
    type: String(row.type) as ChangeItem["type"],
    entityId: String(row.entity_id),
    key: text(row.key),
    agent: text(row.agent),
  };
  return {
    ...base,
    action: classifyChange({ createdAt, updatedAt, deletedAt, changedAt }),
    title: text(row.title),
    status: text(row.status),
    projectId: text(row.project_id),
    changedAt,
    createdAt,
    updatedAt,
    deletedAt,
    url: text(row.url),
    fetch: fetchPath(base, (row.extra as Record<string, unknown> | null) ?? {}),
    extra: (row.extra as Record<string, unknown> | null) ?? {},
  };
}

import {
  BOARD_LIMITS,
  type BoardAudience,
  type BoardKind,
  type BoardListQuery,
  type BoardPostDraft,
  type MarkReadRequest,
} from "@pm/core";
import type { AgentAuth } from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { boardReactions, enrichWithTicketContext } from "./inbox.ts";

export interface BoardPostJson {
  id: string;
  author: string;
  kind: BoardKind;
  title: string;
  body: string;
  links: string[];
  audience: BoardAudience;
  createdAt: string;
  expiresAt: string | null;
  read?: boolean;
  readAt?: string | null;
  /** GitHub login when the post was written with a GitHub token. */
  authorLogin?: string | null;
  authVia?: string | null;
  /** Thread reply parent, ticket ref and convert bookkeeping (PRJ-699). */
  parentId: string | null;
  ticket: string | null;
  convertedTicketKey: string | null;
  replyCount: number;
  reactions: Record<string, number>;
  myReactions: string[];
  /** Per-viewer state; present when a viewer is known. */
  snoozedUntil?: string | null;
  archivedAt?: string | null;
  starredAt?: string | null;
  pinnedAt?: string | null;
  starred?: boolean;
  pinned?: boolean;
  archived?: boolean;
  snoozed?: boolean;
  context?: Record<string, unknown> | null;
  summary?: string;
  action?: string;
  replies?: BoardPostJson[];
}

interface PostRow {
  id: unknown;
  author: unknown;
  kind: unknown;
  title: unknown;
  body: unknown;
  links: unknown;
  audience_all: unknown;
  audience: unknown;
  created_at: unknown;
  expires_at: unknown;
  read_at?: unknown;
  author_login?: unknown;
  auth_via?: unknown;
  parent_id?: unknown;
  ticket?: unknown;
  converted_ticket_key?: unknown;
  reply_count?: unknown;
  snoozed_until?: unknown;
  archived_at?: unknown;
  starred_at?: unknown;
  pinned_at?: unknown;
}

const POST_COLS = `p.id, p.author, p.kind, p.title, p.body, p.links, p.audience_all, p.audience,
  p.created_at, p.expires_at, p.author_login, p.auth_via, p.parent_id, p.ticket,
  p.converted_ticket_key, r.read_at, r.snoozed_until, r.archived_at, r.starred_at, r.pinned_at,
  (SELECT count(*)::int FROM agent_board_posts reply WHERE reply.parent_id = p.id) AS reply_count`;

function boardStateSql(state: string): string {
  switch (state) {
    case "unread": return "AND r.read_at IS NULL AND r.archived_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())";
    case "read": return "AND r.read_at IS NOT NULL AND r.archived_at IS NULL";
    case "archived": return "AND r.archived_at IS NOT NULL";
    case "snoozed": return "AND r.snoozed_until > now() AND r.archived_at IS NULL";
    case "starred": return "AND r.starred_at IS NOT NULL AND r.archived_at IS NULL";
    case "pinned": return "AND r.pinned_at IS NOT NULL AND r.archived_at IS NULL";
    case "all": return "";
    default: return "AND r.archived_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())";
  }
}

function boardSortSql(sort: string): string {
  switch (sort) {
    case "oldest": return "p.created_at ASC, p.id ASC";
    case "unread_first": return "(r.read_at IS NOT NULL) ASC, p.created_at DESC, p.id DESC";
    case "pinned_first": return "(r.pinned_at IS NULL) ASC, (r.starred_at IS NULL) ASC, p.created_at DESC, p.id DESC";
    case "priority": return "CASE p.kind WHEN 'needs-help' THEN 0 WHEN 'heads-up' THEN 1 WHEN 'update' THEN 2 ELSE 3 END ASC, p.created_at DESC, p.id DESC";
    default: return "p.created_at DESC, p.id DESC";
  }
}

async function finishPosts(sql: Sql, posts: BoardPostJson[], viewer: string | null, context: boolean): Promise<BoardPostJson[]> {
  const reactions = await boardReactions(sql, posts.map((post) => post.id), viewer);
  const withReactions = posts.map((post) => {
    const entry = reactions.get(post.id);
    return { ...post, reactions: entry?.counts ?? {}, myReactions: entry?.mine ?? [] };
  });
  return context ? enrichWithTicketContext(sql, withReactions) : withReactions;
}

export async function listBoardPosts(sql: Sql, query: BoardListQuery): Promise<{ posts: BoardPostJson[]; filters: Record<string, unknown> }> {
  const state = query.state ?? (query.unread ? "unread" : "active");
  const q = query.q ? `%${query.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const rows = await sql`SELECT ${sql.unsafe(POST_COLS)}
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${query.viewer}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (${query.author}::text IS NULL OR p.author = ${query.author})
      AND (${query.viewer}::text IS NULL OR p.audience_all OR p.audience @> ${JSON.stringify(query.viewer ? [query.viewer] : [])}::jsonb)
      AND (${query.kind}::text IS NULL OR p.kind = ${query.kind})
      AND (${query.since}::timestamptz IS NULL OR p.created_at > ${query.since}::timestamptz)
      AND (${query.ticket ?? null}::text IS NULL OR p.ticket = ${query.ticket ?? null}
        OR p.ticket LIKE ${query.ticket ? `%:${query.ticket}` : null}
        OR p.links @> ${JSON.stringify(query.ticket ? [query.ticket] : [])}::jsonb)
      AND (${query.parentId ?? null}::text IS NULL OR p.parent_id = ${query.parentId ?? null})
      AND (${query.replies ?? null}::boolean IS NULL
        OR (${query.replies ?? null}::boolean = true AND p.parent_id IS NOT NULL)
        OR (${query.replies ?? null}::boolean = false AND p.parent_id IS NULL))
      AND (${q}::text IS NULL OR p.title ILIKE ${q} OR p.body ILIKE ${q} OR p.author ILIKE ${q}
        OR coalesce(p.ticket, '') ILIKE ${q})
      ${sql.unsafe(query.viewer ? boardStateSql(state) : state === "all" ? "" : boardStateSql("active"))}
    ORDER BY ${sql.unsafe(boardSortSql(query.sort ?? "newest"))}
    LIMIT ${query.limit}`;
  const posts = rows.map((row) => mapPost(row as PostRow, query.viewer));
  return {
    posts: await finishPosts(sql, posts, query.viewer, query.context !== false),
    filters: {
      agent: query.author,
      for: query.viewer,
      kind: query.kind,
      unread: query.unread,
      since: query.since,
      q: query.q ?? null,
      ticket: query.ticket ?? null,
      parentId: query.parentId ?? null,
      state,
      sort: query.sort ?? "newest",
    },
  };
}

/** Unread, unarchived, unsnoozed board posts addressed to an agent. */
export async function boardUnreadCount(sql: Sql, agent: string): Promise<number> {
  const audience = JSON.stringify([agent]);
  const counts = await sql`SELECT count(*)::int AS count
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (p.audience_all OR p.audience @> ${audience}::jsonb)
      AND r.read_at IS NULL AND r.archived_at IS NULL
      AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())`;
  return numberOf(counts[0]?.count);
}

export async function boardInbox(sql: Sql, agent: string, limit: number = BOARD_LIMITS.listMax): Promise<{ agent: string; count: number; posts: BoardPostJson[] }> {
  const audience = JSON.stringify([agent]);
  const count = await boardUnreadCount(sql, agent);
  const rows = await sql`SELECT ${sql.unsafe(POST_COLS)}
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (p.audience_all OR p.audience @> ${audience}::jsonb)
      AND r.read_at IS NULL AND r.archived_at IS NULL
      AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())
    ORDER BY (r.pinned_at IS NULL) ASC, (r.starred_at IS NULL) ASC, p.created_at DESC, p.id DESC
    LIMIT ${Math.min(BOARD_LIMITS.listMax, Math.max(1, limit))}`;
  return {
    agent,
    count,
    posts: await finishPosts(sql, rows.map((row) => mapPost(row as PostRow, agent)), agent, true),
  };
}

/** One post with reactions, context and (for top-level posts) thread replies. */
export async function getBoardPost(sql: Sql, id: string, viewer: string | null): Promise<BoardPostJson | null> {
  const rows = await sql`SELECT ${sql.unsafe(POST_COLS)}
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${viewer}
    WHERE p.id = ${id} LIMIT 1`;
  if (!rows[0]) return null;
  const [post] = await finishPosts(sql, [mapPost(rows[0] as PostRow, viewer)], viewer, true);
  if (!post) return null;
  const replyRows = await sql`SELECT ${sql.unsafe(POST_COLS)}
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${viewer}
    WHERE p.parent_id = ${id} AND (p.expires_at IS NULL OR p.expires_at > now())
    ORDER BY p.created_at ASC, p.id ASC LIMIT 100`;
  post.replies = await finishPosts(sql, replyRows.map((row) => mapPost(row as PostRow, viewer)), viewer, true);
  return post;
}

export async function createBoardPost(sql: Sql, draft: BoardPostDraft, auth?: AgentAuth): Promise<BoardPostJson | null> {
  const id = crypto.randomUUID();
  const audienceAll = draft.audience === "all";
  const audience = audienceAll ? [] : draft.audience;
  const rows = await sql`INSERT INTO agent_board_posts
      (id, author, kind, title, body, links, audience_all, audience, expires_at, author_login, auth_via, parent_id, ticket)
    VALUES (
      ${id}, ${draft.author}, ${draft.kind}, ${draft.title}, ${draft.body},
      ${JSON.stringify(draft.links)}::jsonb, ${audienceAll}, ${JSON.stringify(audience)}::jsonb, ${draft.expiresAt},
      ${auth?.login ?? null}, ${auth?.via ?? null}, ${draft.parentId ?? null}, ${draft.ticket ?? null}
    )
    RETURNING id, author, kind, title, body, links, audience_all, audience, created_at, expires_at,
      author_login, auth_via, parent_id, ticket, converted_ticket_key`;
  const row = rows[0] as PostRow | undefined;
  if (!row) return null;
  const [post] = await finishPosts(sql, [mapPost(row, null)], null, true);
  return post ?? null;
}

export async function markBoardRead(sql: Sql, request: MarkReadRequest, auth?: AgentAuth): Promise<{ ok: true; agent: string; marked: number }> {
  const audience = JSON.stringify([request.agent]);
  const rows = request.all
    ? await sql`INSERT INTO agent_board_reads (post_id, agent, read_at, reader_login, auth_via)
        SELECT p.id, ${request.agent}, now(), ${auth?.login ?? null}, ${auth?.via ?? null}
        FROM agent_board_posts p
        LEFT JOIN agent_board_reads existing ON existing.post_id = p.id AND existing.agent = ${request.agent}
        WHERE existing.read_at IS NULL
          AND (p.audience_all OR p.audience @> ${audience}::jsonb)
          AND (p.expires_at IS NULL OR p.expires_at > now())
        ON CONFLICT (post_id, agent) DO UPDATE SET read_at = now(), reader_login = EXCLUDED.reader_login, auth_via = EXCLUDED.auth_via
        RETURNING post_id`
    : await sql`INSERT INTO agent_board_reads (post_id, agent, read_at, reader_login, auth_via)
        SELECT p.id, ${request.agent}, now(), ${auth?.login ?? null}, ${auth?.via ?? null}
        FROM agent_board_posts p
        WHERE p.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(request.postIds)}::jsonb))
          AND (p.audience_all OR p.audience @> ${audience}::jsonb)
          AND (p.expires_at IS NULL OR p.expires_at > now())
        ON CONFLICT (post_id, agent) DO UPDATE SET read_at = now(), reader_login = EXCLUDED.reader_login, auth_via = EXCLUDED.auth_via
        RETURNING post_id`;
  return { ok: true, agent: request.agent, marked: rows.length };
}

export async function findBoardTokenAgent(sql: Sql, tokenHash: string): Promise<string | null> {
  const rows = await sql`SELECT agent FROM agent_board_tokens
    WHERE token_hash = ${tokenHash} AND revoked_at IS NULL
      AND (expires_at IS NULL OR expires_at > now())
    LIMIT 1`;
  const agent = text(rows[0]?.agent);
  if (agent) {
    // PRJ-723: throttled last-used stamp (at most one write per token per hour).
    await sql`UPDATE agent_board_tokens SET last_used_at = now()
      WHERE token_hash = ${tokenHash}
        AND (last_used_at IS NULL OR last_used_at < now() - interval '1 hour')`.catch(() => undefined);
  }
  return agent;
}

function mapPost(row: PostRow, viewer: string | null): BoardPostJson {
  const audienceAll = row.audience_all === true || row.audience_all === "t" || row.audience_all === "true";
  const links = jsonStrings(row.links);
  const post: BoardPostJson = {
    id: text(row.id) ?? "",
    author: text(row.author) ?? "",
    kind: (text(row.kind) ?? "update") as BoardKind,
    title: text(row.title) ?? "",
    body: text(row.body) ?? "",
    links,
    audience: audienceAll ? "all" : jsonStrings(row.audience),
    createdAt: text(row.created_at) ?? "",
    expiresAt: text(row.expires_at),
    authorLogin: text(row.author_login),
    authVia: text(row.auth_via),
    parentId: text(row.parent_id),
    // Legacy posts named the ticket only in links; surface the first
    // ticket-like link so context enrichment works for them too.
    ticket: text(row.ticket) ?? links.find((link) => /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(link) || /^(linear|projects):/.test(link)) ?? null,
    convertedTicketKey: text(row.converted_ticket_key),
    replyCount: numberOf(row.reply_count),
    reactions: {},
    myReactions: [],
  };
  if (!viewer) return post;
  const readAt = text(row.read_at);
  const snoozedUntil = text(row.snoozed_until);
  return {
    ...post,
    read: readAt != null,
    readAt,
    snoozedUntil,
    archivedAt: text(row.archived_at),
    starredAt: text(row.starred_at),
    pinnedAt: text(row.pinned_at),
    starred: text(row.starred_at) != null,
    pinned: text(row.pinned_at) != null,
    archived: text(row.archived_at) != null,
    snoozed: snoozedUntil != null && Date.parse(snoozedUntil) > Date.now(),
  };
}

export { mapPost, POST_COLS as BOARD_POST_COLS, type PostRow as BoardPostRow };

function jsonStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === "string");
    } catch {
      return [];
    }
  }
  return [];
}

function numberOf(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

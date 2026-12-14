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
}

export async function listBoardPosts(sql: Sql, query: BoardListQuery): Promise<{ posts: BoardPostJson[]; filters: Record<string, unknown> }> {
  const rows = await sql`SELECT p.id, p.author, p.kind, p.title, p.body, p.links, p.audience_all, p.audience,
      p.created_at, p.expires_at, p.author_login, p.auth_via, r.read_at
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${query.viewer}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (${query.author}::text IS NULL OR p.author = ${query.author})
      AND (${query.viewer}::text IS NULL OR p.audience_all OR p.audience @> ${JSON.stringify(query.viewer ? [query.viewer] : [])}::jsonb)
      AND (${query.kind}::text IS NULL OR p.kind = ${query.kind})
      AND (${query.since}::timestamptz IS NULL OR p.created_at > ${query.since}::timestamptz)
      AND (${query.unread}::boolean = false OR r.read_at IS NULL)
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ${query.limit}`;
  return {
    posts: rows.map((row) => mapPost(row as PostRow, query.viewer)),
    filters: {
      agent: query.author,
      for: query.viewer,
      kind: query.kind,
      unread: query.unread,
      since: query.since,
    },
  };
}

export async function boardInbox(sql: Sql, agent: string): Promise<{ agent: string; count: number; posts: BoardPostJson[] }> {
  const audience = JSON.stringify([agent]);
  const counts = await sql`SELECT count(*)::int AS count
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (p.audience_all OR p.audience @> ${audience}::jsonb)
      AND r.read_at IS NULL`;
  const rows = await sql`SELECT p.id, p.author, p.kind, p.title, p.body, p.links, p.audience_all, p.audience,
      p.created_at, p.expires_at, p.author_login, p.auth_via, r.read_at
    FROM agent_board_posts p
    LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
    WHERE (p.expires_at IS NULL OR p.expires_at > now())
      AND (p.audience_all OR p.audience @> ${audience}::jsonb)
      AND r.read_at IS NULL
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ${BOARD_LIMITS.listMax}`;
  return {
    agent,
    count: numberOf(counts[0]?.count),
    posts: rows.map((row) => mapPost(row as PostRow, agent)),
  };
}

export async function createBoardPost(sql: Sql, draft: BoardPostDraft, auth?: AgentAuth): Promise<BoardPostJson | null> {
  const id = crypto.randomUUID();
  const audienceAll = draft.audience === "all";
  const audience = audienceAll ? [] : draft.audience;
  const rows = await sql`INSERT INTO agent_board_posts
      (id, author, kind, title, body, links, audience_all, audience, expires_at, author_login, auth_via)
    VALUES (
      ${id}, ${draft.author}, ${draft.kind}, ${draft.title}, ${draft.body},
      ${JSON.stringify(draft.links)}::jsonb, ${audienceAll}, ${JSON.stringify(audience)}::jsonb, ${draft.expiresAt},
      ${auth?.login ?? null}, ${auth?.via ?? null}
    )
    RETURNING id, author, kind, title, body, links, audience_all, audience, created_at, expires_at, author_login, auth_via`;
  const row = rows[0] as PostRow | undefined;
  return row ? mapPost(row, null) : null;
}

export async function markBoardRead(sql: Sql, request: MarkReadRequest, auth?: AgentAuth): Promise<{ ok: true; agent: string; marked: number }> {
  const audience = JSON.stringify([request.agent]);
  const rows = request.all
    ? await sql`INSERT INTO agent_board_reads (post_id, agent, read_at, reader_login, auth_via)
        SELECT p.id, ${request.agent}, now(), ${auth?.login ?? null}, ${auth?.via ?? null}
        FROM agent_board_posts p
        WHERE NOT EXISTS (
          SELECT 1 FROM agent_board_reads existing WHERE existing.post_id = p.id AND existing.agent = ${request.agent}
        )
          AND (p.audience_all OR p.audience @> ${audience}::jsonb)
          AND (p.expires_at IS NULL OR p.expires_at > now())
        ON CONFLICT (post_id, agent) DO NOTHING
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
    LIMIT 1`;
  return text(rows[0]?.agent);
}

function mapPost(row: PostRow, viewer: string | null): BoardPostJson {
  const audienceAll = row.audience_all === true || row.audience_all === "t" || row.audience_all === "true";
  const post: BoardPostJson = {
    id: text(row.id) ?? "",
    author: text(row.author) ?? "",
    kind: (text(row.kind) ?? "update") as BoardKind,
    title: text(row.title) ?? "",
    body: text(row.body) ?? "",
    links: jsonStrings(row.links),
    audience: audienceAll ? "all" : jsonStrings(row.audience),
    createdAt: text(row.created_at) ?? "",
    expiresAt: text(row.expires_at),
    authorLogin: text(row.author_login),
    authVia: text(row.auth_via),
  };
  if (!viewer) return post;
  const readAt = text(row.read_at);
  return { ...post, read: readAt != null, readAt };
}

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

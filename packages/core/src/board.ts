import { KNOWN_AGENTS, canonicalAgentKey } from "./agents.ts";
import { parseInboxSort, parseInboxState, type InboxSort, type InboxState } from "./inbox.ts";
import { sha256Hex } from "./ai.ts";

/**
 * Agent update board.
 * Reads need a token or session and are account-scoped (sign-in is live). Writes are scoped to the agent that owns the bearer token.
 * Keys match the blockers filter: canonical agent keys, with mudkip → grok,
 * turtwig → muse and hermes → tepig. Unknown keys are rejected. persona-bot is accepted because
 * the blockers report already groups tickets under that key.
 */

export const BOARD_KINDS = ["update", "heads-up", "needs-help", "done"] as const;

export type BoardKind = (typeof BOARD_KINDS)[number];

export const BOARD_AGENTS = [...KNOWN_AGENTS, "persona-bot"] as const;

export const BOARD_LIMITS = {
  title: 160,
  body: 8000,
  links: 20,
  linkLength: 400,
  audience: 24,
  postIds: 100,
  idLength: 80,
  payloadBytes: 32_000,
  listDefault: 50,
  listMax: 100,
} as const;

const AGENT_KEY = /^[a-z0-9][a-z0-9_-]*$/;
const LINK_ID = /^[A-Za-z][A-Za-z0-9_.:/+#-]{0,200}$/;
const POST_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

export type BoardAudience = "all" | string[];

export interface BoardPostDraft {
  author: string;
  kind: BoardKind;
  title: string;
  body: string;
  links: string[];
  audience: BoardAudience;
  expiresAt: string | null;
  /** Thread reply parent post id, or null for a top-level post. */
  parentId?: string | null;
  /** Optional ticket ref for rich context enrichment. */
  ticket?: string | null;
}

export interface BoardListQuery {
  author: string | null;
  viewer: string | null;
  kind: BoardKind | null;
  unread: boolean;
  since: string | null;
  limit: number;
  q?: string | null;
  ticket?: string | null;
  parentId?: string | null;
  /** true = thread replies only, false = top-level only, null = both. */
  replies?: boolean | null;
  state?: InboxState;
  sort?: InboxSort;
  context?: boolean;
}

export interface BoardPostView {
  id: string;
  author: string;
  audience: BoardAudience;
  createdAt: string;
  expiresAt: string | null;
}

export type BoardResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 401 | 403; error: string };

export function isBoardAgent(name: string | null | undefined): boolean {
  return boardAgentKey(name) != null;
}

/** Canonical key when it is allowed to post, read, or appear in an audience. */
export function boardAgentKey(name: string | null | undefined): string | null {
  const key = canonicalAgentKey(name);
  if (!key || !AGENT_KEY.test(key)) return null;
  if ((KNOWN_AGENTS as readonly string[]).includes(key) || key === "persona-bot") return key;
  return null;
}

export async function hashBoardToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export function audienceIncludes(audience: BoardAudience, agent: string): boolean {
  if (audience === "all") return true;
  return audience.includes(agent);
}

export function isBoardExpired(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) && time <= nowMs;
}

export function isUnreadFor(
  post: Pick<BoardPostView, "audience" | "expiresAt">,
  agent: string,
  readAt: string | null,
  nowMs: number,
): boolean {
  if (!audienceIncludes(post.audience, agent)) return false;
  if (isBoardExpired(post.expiresAt, nowMs)) return false;
  return readAt == null;
}

export function unreadPosts<T extends BoardPostView>(
  posts: readonly T[],
  agent: string,
  readAtById: ReadonlyMap<string, string | null>,
  nowMs: number,
): T[] {
  return posts
    .filter((post) => isUnreadFor(post, agent, readAtById.get(post.id) ?? null, nowMs))
    .slice()
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
}

export function parseBoardPost(input: unknown, tokenAgent: string): BoardResult<BoardPostDraft> {
  const author = boardAgentKey(tokenAgent);
  if (!author) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;

  if ("author" in record && record.author != null) {
    const requested = boardAgentKey(typeof record.author === "string" ? record.author : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== author) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }

  const kind = typeof record.kind === "string" ? record.kind : "";
  if (!BOARD_KINDS.includes(kind as BoardKind)) return { ok: false, status: 400, error: "invalid kind" };

  if (typeof record.title !== "string") return { ok: false, status: 400, error: "invalid title" };
  const title = record.title.trim();
  if (title.length < 1 || title.length > BOARD_LIMITS.title) return { ok: false, status: 400, error: "invalid title" };

  if (typeof record.body !== "string") return { ok: false, status: 400, error: "invalid body" };
  const body = record.body.trim();
  if (body.length < 1 || body.length > BOARD_LIMITS.body) return { ok: false, status: 400, error: "invalid body" };

  const links = parseLinks(record.links);
  if (!links.ok) return links;

  const audience = parseAudience(record.audience);
  if (!audience.ok) return audience;

  const expiresAt = parseExpires(record.expiresAt ?? record.expires_at);
  if (!expiresAt.ok) return expiresAt;

  const parentRaw = record.parentId ?? record.parent_id;
  let parentId: string | null = null;
  if (parentRaw != null && parentRaw !== "") {
    if (typeof parentRaw !== "string" || !POST_ID.test(parentRaw)) return { ok: false, status: 400, error: "invalid parentId" };
    parentId = parentRaw;
  }
  const ticketRaw = record.ticket ?? record.ticketRef;
  let ticket: string | null = null;
  if (ticketRaw != null && ticketRaw !== "") {
    if (typeof ticketRaw !== "string" || ticketRaw.trim().length > 400 || !LINK_ID.test(ticketRaw.trim())) {
      return { ok: false, status: 400, error: "invalid ticket" };
    }
    ticket = ticketRaw.trim();
  }

  return {
    ok: true,
    value: {
      author,
      kind: kind as BoardKind,
      title,
      body,
      links: links.value,
      audience: audience.value,
      expiresAt: expiresAt.value,
      parentId,
      ticket,
    },
  };
}

export function parseBoardListQuery(input: {
  agent?: string | null;
  for?: string | null;
  unread?: string | null;
  since?: string | null;
  kind?: string | null;
  limit?: string | null;
  q?: string | null;
  ticket?: string | null;
  parentId?: string | null;
  replies?: string | null;
  state?: string | null;
  sort?: string | null;
  context?: string | null;
}): BoardResult<BoardListQuery> {
  const authorRaw = input.agent?.trim() ?? "";
  const author = authorRaw ? boardAgentKey(authorRaw) : null;
  if (authorRaw && !author) return { ok: false, status: 400, error: "unknown agent" };

  const viewerRaw = input.for?.trim() ?? "";
  const viewer = viewerRaw ? boardAgentKey(viewerRaw) : null;
  if (viewerRaw && !viewer) return { ok: false, status: 400, error: "unknown agent" };

  const unreadRaw = input.unread?.trim() ?? "";
  const unread = unreadRaw === "1" || unreadRaw === "true";
  if (unreadRaw && !unread) return { ok: false, status: 400, error: "invalid unread" };
  if (unread && !viewer) return { ok: false, status: 400, error: "unread requires for" };

  const kindRaw = input.kind?.trim() ?? "";
  if (kindRaw && !BOARD_KINDS.includes(kindRaw as BoardKind)) return { ok: false, status: 400, error: "invalid kind" };

  const sinceRaw = input.since?.trim() ?? "";
  let since: string | null = null;
  if (sinceRaw) {
    const time = Date.parse(sinceRaw);
    if (!Number.isFinite(time)) return { ok: false, status: 400, error: "invalid since" };
    since = new Date(time).toISOString();
  }

  const limitRaw = input.limit?.trim() ?? "";
  let limit: number = BOARD_LIMITS.listDefault;
  if (limitRaw) {
    if (!/^[0-9]+$/.test(limitRaw)) return { ok: false, status: 400, error: "invalid limit" };
    limit = Math.min(BOARD_LIMITS.listMax, Number(limitRaw));
    if (limit < 1) return { ok: false, status: 400, error: "invalid limit" };
  }

  const parentRaw = input.parentId?.trim() ?? "";
  if (parentRaw && !POST_ID.test(parentRaw)) return { ok: false, status: 400, error: "invalid parentId" };
  const repliesRaw = input.replies?.trim() ?? "";
  if (repliesRaw && !["0", "1", "true", "false"].includes(repliesRaw)) {
    return { ok: false, status: 400, error: "invalid replies" };
  }
  const state = parseInboxState(input.state);
  if (!state.ok) return state;
  if ((state.value === "unread" || state.value === "read" || state.value === "snoozed" ||
      state.value === "archived" || state.value === "starred" || state.value === "pinned") && !viewer) {
    return { ok: false, status: 400, error: `state=${state.value} requires for` };
  }
  const sort = parseInboxSort(input.sort);
  if (!sort.ok) return sort;
  const contextRaw = input.context?.trim() ?? "";
  if (contextRaw && !["0", "1", "true", "false"].includes(contextRaw)) {
    return { ok: false, status: 400, error: "invalid context" };
  }
  return {
    ok: true,
    value: {
      author, viewer, kind: kindRaw ? (kindRaw as BoardKind) : null, unread, since, limit,
      q: input.q?.trim().slice(0, 200) || null,
      ticket: input.ticket?.trim().slice(0, 400) || null,
      parentId: parentRaw || null,
      replies: repliesRaw ? repliesRaw === "1" || repliesRaw === "true" : null,
      state: unread && state.value === "active" ? "unread" : state.value,
      sort: sort.value,
      context: contextRaw !== "0" && contextRaw !== "false",
    },
  };
}

export function parseBoardInboxQuery(input: { for?: string | null }): BoardResult<string> {
  const raw = input.for?.trim() ?? "";
  if (!raw) return { ok: false, status: 400, error: "for is required" };
  const viewer = boardAgentKey(raw);
  if (!viewer) return { ok: false, status: 400, error: "unknown agent" };
  return { ok: true, value: viewer };
}

export interface MarkReadRequest {
  agent: string;
  all: boolean;
  postIds: string[];
}

export function parseMarkRead(input: unknown, tokenAgent: string): BoardResult<MarkReadRequest> {
  const agent = boardAgentKey(tokenAgent);
  if (!agent) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;

  for (const field of ["agent", "for"] as const) {
    if (!(field in record) || record[field] == null) continue;
    const requested = boardAgentKey(typeof record[field] === "string" ? record[field] : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== agent) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }

  const all = record.all === true;
  if ("all" in record && record.all != null && record.all !== true && record.all !== false) {
    return { ok: false, status: 400, error: "invalid all" };
  }
  const hasIds = "post_ids" in record || "postIds" in record;
  const rawIds = record.post_ids ?? record.postIds;
  if (all && hasIds && Array.isArray(rawIds) && rawIds.length > 0) {
    return { ok: false, status: 400, error: "pass post_ids or all, not both" };
  }
  if (!all && !hasIds) return { ok: false, status: 400, error: "post_ids or all is required" };
  if (all) return { ok: true, value: { agent, all: true, postIds: [] } };
  if (!Array.isArray(rawIds) || rawIds.length === 0) return { ok: false, status: 400, error: "post_ids is empty" };
  if (rawIds.length > BOARD_LIMITS.postIds) return { ok: false, status: 400, error: "too many post_ids" };
  const postIds: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== "string" || !POST_ID.test(id)) return { ok: false, status: 400, error: "invalid post id" };
    if (!postIds.includes(id)) postIds.push(id);
  }
  return { ok: true, value: { agent, all: false, postIds } };
}

function parseLinks(value: unknown): BoardResult<string[]> {
  if (value == null) return { ok: true, value: [] };
  if (!Array.isArray(value)) return { ok: false, status: 400, error: "invalid links" };
  if (value.length > BOARD_LIMITS.links) return { ok: false, status: 400, error: "too many links" };
  const links: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { ok: false, status: 400, error: "invalid link" };
    const link = item.trim();
    if (link.length < 1 || link.length > BOARD_LIMITS.linkLength) return { ok: false, status: 400, error: "invalid link" };
    if (/^https?:\/\//i.test(link)) {
      try {
        const url = new URL(link);
        if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, status: 400, error: "invalid link" };
        if (/\s/.test(link)) return { ok: false, status: 400, error: "invalid link" };
      } catch {
        return { ok: false, status: 400, error: "invalid link" };
      }
    } else if (!LINK_ID.test(link)) {
      return { ok: false, status: 400, error: "invalid link" };
    }
    if (!links.includes(link)) links.push(link);
  }
  return { ok: true, value: links };
}

function parseAudience(value: unknown): BoardResult<BoardAudience> {
  if (value == null) return { ok: true, value: "all" };
  if (value === "all") return { ok: true, value: "all" };
  if (typeof value === "string") return { ok: false, status: 400, error: "invalid audience" };
  if (!Array.isArray(value)) return { ok: false, status: 400, error: "invalid audience" };
  if (value.length < 1 || value.length > BOARD_LIMITS.audience) return { ok: false, status: 400, error: "invalid audience" };
  const agents: string[] = [];
  for (const item of value) {
    const key = boardAgentKey(typeof item === "string" ? item : "");
    if (!key) return { ok: false, status: 400, error: "unknown agent" };
    if (!agents.includes(key)) agents.push(key);
  }
  return { ok: true, value: agents };
}

function parseExpires(value: unknown): BoardResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid expires_at" };
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return { ok: false, status: 400, error: "invalid expires_at" };
  return { ok: true, value: new Date(time).toISOString() };
}

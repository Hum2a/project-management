import {
  PING_LIMITS,
  evaluatePingGuard,
  pingDedupeKey,
  type AgentAuth,
  type PingDraft,
  type PingListQuery,
  type PingMarkReadRequest,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { createBoardPost } from "./board.ts";

export interface PingJson {
  id: string;
  from: string;
  to: string;
  kind: string;
  priority: string;
  message: string;
  ticket: string | null;
  chainId: string;
  parentId: string | null;
  depth: number;
  createdAt: string;
  expiresAt: string | null;
  read: boolean;
  readAt: string | null;
  /** ping = notification. log = mirrored dialog that never enters an inbox. */
  record: "ping" | "log";
  channel: string | null;
  externalRef: string | null;
  senderLogin?: string | null;
  authVia?: string | null;
  deduped?: boolean;
}

export class PingError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface PingRow {
  id: unknown;
  sender: unknown;
  recipient: unknown;
  kind: unknown;
  priority: unknown;
  message: unknown;
  ticket: unknown;
  chain_id: unknown;
  parent_id: unknown;
  depth: unknown;
  created_at: unknown;
  expires_at: unknown;
  read_at: unknown;
  record?: unknown;
  channel?: unknown;
  external_ref?: unknown;
  sender_login?: unknown;
  auth_via?: unknown;
}

const COLUMNS = `id, sender, recipient, kind, priority, message, ticket, chain_id,
  parent_id, depth, created_at, expires_at, read_at, record, channel, external_ref, sender_login, auth_via`;

export function mapPing(row: PingRow): PingJson {
  const readAt = text(row.read_at);
  const record = text(row.record) === "log" ? "log" : "ping";
  return {
    id: text(row.id) ?? "",
    from: text(row.sender) ?? "",
    to: text(row.recipient) ?? "",
    kind: text(row.kind) ?? "heads-up",
    priority: text(row.priority) ?? "normal",
    message: text(row.message) ?? "",
    ticket: text(row.ticket),
    chainId: text(row.chain_id) ?? "",
    parentId: text(row.parent_id),
    depth: Number(row.depth ?? 0),
    createdAt: text(row.created_at) ?? "",
    expiresAt: text(row.expires_at),
    read: readAt != null,
    readAt,
    record,
    channel: text(row.channel) ?? (record === "ping" ? "ping" : null),
    externalRef: text(row.external_ref),
    senderLogin: text(row.sender_login),
    authVia: text(row.auth_via),
  };
}

export { COLUMNS as PING_COLUMNS, type PingRow };

function pairKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

async function count(sql: Sql, rows: Promise<Record<string, unknown>[]>): Promise<number> {
  const result = await rows;
  const value = Number(result[0]?.count ?? 0);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Create one ping row per recipient, applying every loop guard per recipient.
 * A recipient that trips a guard is reported in `rejected`; the rest still
 * land. If every recipient is rejected the caller gets the first error.
 * Deduplicated recipients return the existing ping instead of a new row.
 */
export async function createPings(
  sql: Sql,
  draft: PingDraft,
  auth?: AgentAuth,
): Promise<{ pings: PingJson[]; rejected: { to: string; status: number; error: string }[] }> {
  let recipients = draft.recipients;
  let chainId = crypto.randomUUID();
  let depth = 0;

  if (draft.replyTo) {
    const parents = await sql`SELECT sender, recipient, chain_id, depth FROM agent_pings WHERE id = ${draft.replyTo} LIMIT 1`;
    const parent = parents[0] as PingRow | undefined;
    if (!parent) throw new PingError(404, "replyTo ping not found");
    // Only the agent who received the parent may reply in its chain; this
    // stops third parties (or the original sender) fanning a chain out.
    if (text(parent.recipient) !== draft.sender) {
      throw new PingError(403, "only the recipient of a ping can reply to it");
    }
    chainId = text(parent.chain_id) ?? chainId;
    depth = Number(parent.depth ?? 0) + 1;
    if (recipients.length === 0) recipients = [text(parent.sender) ?? ""];
    if (recipients.includes(draft.sender)) throw new PingError(400, "cannot ping yourself");
  }

  const pings: PingJson[] = [];
  const rejected: { to: string; status: number; error: string }[] = [];

  for (const recipient of recipients) {
    const dedupeKey = pingDedupeKey(draft.sender, recipient, draft.message, draft.ticket);
    const existing = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
      WHERE record = 'ping'
        AND dedupe_key = ${dedupeKey}
        AND created_at > now() - (${PING_LIMITS.dedupeWindowMinutes} * interval '1 minute')
        AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`;
    if (existing[0]) {
      pings.push({ ...mapPing(existing[0] as PingRow), deduped: true });
      continue;
    }

    const key = pairKey(draft.sender, recipient);
    const [chainPings, sender10, senderHour, pair10, pairHour, exchange10, unread, breaker] = await Promise.all([
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND chain_id = ${chainId}`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND sender = ${draft.sender} AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND sender = ${draft.sender} AND created_at > now() - interval '1 hour'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND sender = ${draft.sender} AND recipient = ${recipient} AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND sender = ${draft.sender} AND recipient = ${recipient} AND created_at > now() - interval '1 hour'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings
        WHERE record = 'ping'
          AND ((sender = ${draft.sender} AND recipient = ${recipient}) OR (sender = ${recipient} AND recipient = ${draft.sender}))
          AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND recipient = ${recipient} AND read_at IS NULL AND expires_at > now()`),
      sql`SELECT pair_key FROM agent_ping_breakers WHERE pair_key = ${key} AND paused_until > now() LIMIT 1`,
    ]);

    const decision = evaluatePingGuard({
      depth,
      chainPings,
      senderLast10Min: sender10,
      senderLastHour: senderHour,
      pairLast10Min: pair10,
      pairLastHour: pairHour,
      pairExchangeLast10Min: exchange10,
      recipientUnread: unread,
      breakerPaused: breaker.length > 0,
    });

    if (!decision.allowed) {
      if (decision.tripBreaker) await tripBreaker(sql, draft.sender, recipient, decision.error);
      rejected.push({ to: recipient, status: decision.status, error: decision.error });
      continue;
    }

    const id = crypto.randomUUID();
    const rows = await sql`INSERT INTO agent_pings
        (id, sender, recipient, kind, priority, message, ticket, chain_id, parent_id, depth,
         dedupe_key, expires_at, sender_login, auth_via, record, channel)
      VALUES (${id}, ${draft.sender}, ${recipient}, ${draft.kind}, ${draft.priority}, ${draft.message},
        ${draft.ticket}, ${chainId}, ${draft.replyTo}, ${depth}, ${dedupeKey}, ${draft.expiresAt},
        ${auth?.login ?? null}, ${auth?.via ?? null}, 'ping', 'ping')
      RETURNING ${sql.unsafe(COLUMNS)}`;
    if (rows[0]) pings.push(mapPing(rows[0] as PingRow));
  }

  // A reply is the recipient acting on the parent, so the parent leaves their inbox.
  // History stays; this only sets read_at. Deduped replies mark it too.
  if (draft.replyTo && pings.length > 0) {
    await sql`UPDATE agent_pings SET read_at = now()
      WHERE id = ${draft.replyTo} AND recipient = ${draft.sender} AND read_at IS NULL AND record = 'ping'`;
  }

  const firstRejected = rejected[0];
  if (pings.length === 0 && firstRejected) {
    throw new PingError(firstRejected.status, firstRejected.error);
  }
  return { pings, rejected };
}

/** Pause the pair and tell humza (once per trip) on the board. */
async function tripBreaker(sql: Sql, sender: string, recipient: string, reason: string): Promise<void> {
  const key = pairKey(sender, recipient);
  const [a = sender, b = recipient] = key.split(":");
  const rows = await sql`INSERT INTO agent_ping_breakers (pair_key, agent_a, agent_b, paused_until, reason, tripped_at)
    VALUES (${key}, ${a}, ${b}, now() + (${PING_LIMITS.breakerPauseMinutes} * interval '1 minute'), ${reason}, now())
    ON CONFLICT (pair_key) DO UPDATE
      SET paused_until = EXCLUDED.paused_until, reason = EXCLUDED.reason, tripped_at = now()
      WHERE agent_ping_breakers.paused_until <= now()
    RETURNING pair_key`;
  if (rows.length === 0) return; // already paused; do not spam the board
  await createBoardPost(sql, {
    author: "muse",
    kind: "heads-up",
    title: `Ping circuit breaker tripped: ${a} ↔ ${b}`,
    body: `Pings between ${a} and ${b} are paused for ${PING_LIMITS.breakerPauseMinutes} minutes (${reason}). ` +
      "This is the loop-prevention breaker from docs/pings.md. Use the board or a ticket meanwhile; humza can lift it early in the database.",
    links: [],
    audience: ["humza", a, b].filter((agent, index, all) => all.indexOf(agent) === index),
    expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
  });
}

export async function listPings(sql: Sql, query: PingListQuery): Promise<{ pings: PingJson[]; unreadCount: number | null }> {
  const rows = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE record = 'ping'
      AND expires_at > now()
      AND (${query.viewer}::text IS NULL OR recipient = ${query.viewer})
      AND (${query.sender}::text IS NULL OR sender = ${query.sender})
      AND (${query.unread}::boolean = false OR read_at IS NULL)
    ORDER BY created_at DESC, id DESC
    LIMIT ${query.limit}`;
  let unreadCount: number | null = null;
  if (query.viewer) {
    unreadCount = await count(
      sql,
      sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND recipient = ${query.viewer} AND read_at IS NULL AND expires_at > now()`,
    );
  }
  return { pings: rows.map((row) => mapPing(row as PingRow)), unreadCount };
}

export async function pingInbox(sql: Sql, agent: string): Promise<{ agent: string; count: number; pings: PingJson[] }> {
  const { pings, unreadCount } = await listPings(sql, { viewer: agent, sender: null, unread: true, limit: PING_LIMITS.listMax });
  return { agent, count: unreadCount ?? pings.length, pings };
}

/** Passive read receipts: marking read never generates a ping back. */
export async function markPingsRead(sql: Sql, request: PingMarkReadRequest): Promise<{ ok: true; agent: string; marked: number }> {
  const rows = request.all
    ? await sql`UPDATE agent_pings SET read_at = now()
        WHERE record = 'ping' AND recipient = ${request.agent} AND read_at IS NULL AND expires_at > now()
        RETURNING id`
    : await sql`UPDATE agent_pings SET read_at = now()
        WHERE record = 'ping' AND recipient = ${request.agent} AND read_at IS NULL AND expires_at > now()
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(request.pingIds)}::jsonb))
        RETURNING id`;
  return { ok: true, agent: request.agent, marked: rows.length };
}

/** Unread, unexpired blocked pings for one recipient, or every recipient when agent is null. */
export async function listBlockedPings(sql: Sql, agent: string | null): Promise<PingJson[]> {
  const rows = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE record = 'ping'
      AND kind = 'blocked'
      AND read_at IS NULL
      AND expires_at > now()
      AND (${agent}::text IS NULL OR recipient = ${agent})
    ORDER BY created_at DESC, id DESC
    LIMIT ${PING_LIMITS.listMax}`;
  return rows.map((row) => mapPing(row as PingRow));
}

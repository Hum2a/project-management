import {
  PING_LIMITS,
  boardAgentKey,
  evaluatePingGuard,
  pingDedupeKey,
  pingReceiptDraft,
  shouldConfirmPingReceipt,
  type AgentAuth,
  type PingDraft,
  type PingKind,
  type PingListQuery,
  type PingMarkReadRequest,
  type PingPriority,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { createBoardPost } from "./board.ts";
import { enrichWithTicketContext } from "./inbox.ts";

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
  /** When the system board confirmation to humza was claimed (first read). */
  receiptConfirmedAt: string | null;
  receiptBoardPostId: string | null;
  /** ping = notification. log = mirrored dialog that never enters an inbox. */
  record: "ping" | "log";
  channel: string | null;
  externalRef: string | null;
  senderLogin?: string | null;
  authVia?: string | null;
  /** Set for system-generated pings (e.g. "blocker") so they are not manual quota. */
  autoSource?: string | null;
  deduped?: boolean;
  /** Per-recipient inbox state (PRJ-699). */
  snoozedUntil: string | null;
  archivedAt: string | null;
  starredAt: string | null;
  pinnedAt: string | null;
  starred: boolean;
  pinned: boolean;
  archived: boolean;
  snoozed: boolean;
  assignedBy: string | null;
  assignedAt: string | null;
  convertedTicketKey: string | null;
  /** Stored rich-context snapshot for system digest pings. */
  context?: Record<string, unknown> | null;
  /** Human summary/action derived from the ticket card on read. */
  summary?: string;
  action?: string;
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
  receipt_confirmed_at?: unknown;
  receipt_board_post_id?: unknown;
  record?: unknown;
  channel?: unknown;
  external_ref?: unknown;
  sender_login?: unknown;
  auth_via?: unknown;
  auto_source?: unknown;
  snoozed_until?: unknown;
  archived_at?: unknown;
  starred_at?: unknown;
  pinned_at?: unknown;
  context?: unknown;
  assigned_by?: unknown;
  assigned_at?: unknown;
  converted_ticket_key?: unknown;
}

const COLUMNS = `id, sender, recipient, kind, priority, message, ticket, chain_id,
  parent_id, depth, created_at, expires_at, read_at, receipt_confirmed_at, receipt_board_post_id,
  record, channel, external_ref, sender_login, auth_via, auto_source,
  snoozed_until, archived_at, starred_at, pinned_at, context, assigned_by, assigned_at,
  converted_ticket_key`;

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
    receiptConfirmedAt: text(row.receipt_confirmed_at),
    receiptBoardPostId: text(row.receipt_board_post_id),
    record,
    channel: text(row.channel) ?? (record === "ping" ? "ping" : null),
    externalRef: text(row.external_ref),
    senderLogin: text(row.sender_login),
    authVia: text(row.auth_via),
    autoSource: text(row.auto_source),
    snoozedUntil: text(row.snoozed_until),
    archivedAt: text(row.archived_at),
    starredAt: text(row.starred_at),
    pinnedAt: text(row.pinned_at),
    starred: text(row.starred_at) != null,
    pinned: text(row.pinned_at) != null,
    archived: text(row.archived_at) != null,
    snoozed: (() => { const until = text(row.snoozed_until); return until != null && Date.parse(until) > Date.now(); })(),
    assignedBy: text(row.assigned_by),
    assignedAt: text(row.assigned_at),
    convertedTicketKey: text(row.converted_ticket_key),
    context: row.context && typeof row.context === "object" && !Array.isArray(row.context)
      && Object.keys(row.context as Record<string, unknown>).length > 0
      ? (row.context as Record<string, unknown>)
      : null,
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
    const parents = await sql`SELECT sender, recipient, chain_id, depth FROM agent_pings
      WHERE id = ${draft.replyTo} AND record = 'ping' AND expires_at > now() LIMIT 1`;
    const parent = parents[0] as PingRow | undefined;
    if (!parent) throw new PingError(404, "replyTo ping not found or expired");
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
    const dedupeKey = pingDedupeKey(draft.sender, recipient, draft.message, draft.ticket ?? null);
    // Only an unread ping with the same kind dedupes: once the recipient has
    // read the earlier one, re-sending the same message is a new action, not
    // a duplicate. A different kind (e.g. ready ΓåÆ blocked) is never swallowed.
    const existing = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
      WHERE record = 'ping'
        AND auto_source IS NULL
        AND dedupe_key = ${dedupeKey}
        AND kind = ${draft.kind}
        AND read_at IS NULL
        AND created_at > now() - (${PING_LIMITS.dedupeWindowMinutes} * interval '1 minute')
        AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`;
    if (existing[0]) {
      pings.push({ ...mapPing(existing[0] as PingRow), deduped: true });
      continue;
    }

    const key = pairKey(draft.sender, recipient);
    const [chainPings, sender10, senderHour, pair10, pairHour, exchange10, unread, breaker] = await Promise.all([
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND auto_source IS NULL AND chain_id = ${chainId}`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND auto_source IS NULL AND sender = ${draft.sender} AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND auto_source IS NULL AND sender = ${draft.sender} AND created_at > now() - interval '1 hour'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND auto_source IS NULL AND sender = ${draft.sender} AND recipient = ${recipient} AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND auto_source IS NULL AND sender = ${draft.sender} AND recipient = ${recipient} AND created_at > now() - interval '1 hour'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings
        WHERE record = 'ping' AND auto_source IS NULL
          AND ((sender = ${draft.sender} AND recipient = ${recipient}) OR (sender = ${recipient} AND recipient = ${draft.sender}))
          AND created_at > now() - interval '10 minutes'`),
      count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND recipient = ${recipient} AND read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now()) AND expires_at > now()`),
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
        ${draft.ticket ?? null}, ${chainId}, ${draft.replyTo}, ${depth}, ${dedupeKey}, ${draft.expiresAt},
        ${auth?.login ?? null}, ${auth?.via ?? null}, 'ping', 'ping')
      RETURNING ${sql.unsafe(COLUMNS)}`;
    if (rows[0]) pings.push(mapPing(rows[0] as PingRow));
  }

  // A reply is the recipient acting on the parent, so the parent leaves their inbox.
  // History stays; this only sets read_at. Deduped replies mark it too.
  if (draft.replyTo && pings.length > 0) {
    const parentRows = await sql`UPDATE agent_pings SET read_at = now()
      WHERE id = ${draft.replyTo} AND recipient = ${draft.sender} AND read_at IS NULL AND record = 'ping'
      RETURNING ${sql.unsafe(COLUMNS)}`;
    // Replying is a first read too: confirm receipt to humza (board only,
    // never a ping back). Already-read parents were confirmed when read.
    if (parentRows[0]) {
      await confirmPingReceipts(sql, [mapPing(parentRows[0] as PingRow)]);
    }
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
    ON CONFLICT (account_id, pair_key) DO UPDATE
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

const PRIORITY_ORDER = `CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

function pingStateSql(state: string): string {
  switch (state) {
    case "unread": return "AND read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())";
    case "read": return "AND read_at IS NOT NULL AND archived_at IS NULL";
    case "archived": return "AND archived_at IS NOT NULL";
    case "snoozed": return "AND snoozed_until > now() AND archived_at IS NULL";
    case "starred": return "AND starred_at IS NOT NULL AND archived_at IS NULL";
    case "pinned": return "AND pinned_at IS NOT NULL AND archived_at IS NULL";
    case "all": return "";
    default: return "AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())";
  }
}

function pingSortSql(sort: string): string {
  switch (sort) {
    case "oldest": return "created_at ASC, id ASC";
    case "priority": return `${PRIORITY_ORDER} ASC, created_at DESC, id DESC`;
    case "unread_first": return `(read_at IS NOT NULL) ASC, ${PRIORITY_ORDER} ASC, created_at DESC, id DESC`;
    case "pinned_first": return "(pinned_at IS NULL) ASC, (starred_at IS NULL) ASC, created_at DESC, id DESC";
    default: return "created_at DESC, id DESC";
  }
}

export async function listPings(sql: Sql, query: PingListQuery): Promise<{ pings: PingJson[]; unreadCount: number | null }> {
  const state = query.state ?? (query.unread ? "unread" : "active");
  const q = query.q ? `%${query.q.replace(/[%_\\]/g, "\\$&")}%` : null;
  const rows = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE record = 'ping'
      AND expires_at > now()
      AND (${query.viewer}::text IS NULL OR recipient = ${query.viewer})
      AND (${query.sender}::text IS NULL OR sender = ${query.sender})
      AND (${query.kind ?? null}::text IS NULL OR kind = ${query.kind ?? null})
      AND (${query.priority ?? null}::text IS NULL OR priority = ${query.priority ?? null})
      AND (${query.ticket ?? null}::text IS NULL OR ticket = ${query.ticket ?? null}
        OR ticket LIKE ${query.ticket ? `%:${query.ticket}` : null})
      AND (${query.autoSource ?? null}::text IS NULL OR auto_source = ${query.autoSource ?? null})
      AND (${q}::text IS NULL OR message ILIKE ${q} OR coalesce(ticket, '') ILIKE ${q}
        OR sender ILIKE ${q} OR recipient ILIKE ${q})
      ${sql.unsafe(pingStateSql(state))}
    ORDER BY ${sql.unsafe(pingSortSql(query.sort ?? "newest"))}
    LIMIT ${query.limit}`;
  let unreadCount: number | null = null;
  if (query.viewer) {
    unreadCount = await count(
      sql,
      sql`SELECT count(*)::int AS count FROM agent_pings
        WHERE record = 'ping' AND recipient = ${query.viewer} AND read_at IS NULL
          AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())
          AND expires_at > now()`,
    );
  }
  const pings = rows.map((row) => mapPing(row as PingRow));
  return {
    pings: query.context === false ? pings : await enrichWithTicketContext(sql, pings),
    unreadCount,
  };
}

export async function pingInbox(sql: Sql, agent: string, limit: number = PING_LIMITS.listMax): Promise<{ agent: string; count: number; pings: PingJson[] }> {
  const { pings, unreadCount } = await listPings(sql, {
    viewer: agent, sender: null, unread: true, limit: Math.min(PING_LIMITS.listMax, Math.max(1, limit)), sort: "unread_first",
  });
  return { agent, count: unreadCount ?? pings.length, pings };
}

export interface PingReceiptConfirmation {
  pingIds: string[];
  boardPostId: string;
  title: string;
}

/** Confirmation posts per recipient per hour; batches coalesce into one. */
export const RECEIPT_CONFIRMATION_POSTS_PER_HOUR = 30;

/**
 * Confirm first reads to humza on the board (audience: humza only).
 * Exactly-once per ping: receipt_confirmed_at is claimed atomically, so a
 * re-read or a concurrent mark-read cannot post twice. Several pings first
 * read in one batch coalesce into a single post listing each one. This
 * never creates a ping, so it cannot start a loop. A failed board post
 * clears the claim, and the next mark-read for that ping retries — marking
 * read itself never fails because a confirmation did.
 */
export async function confirmPingReceipts(
  sql: Sql,
  candidates: readonly PingJson[],
): Promise<PingReceiptConfirmation[]> {
  const eligible = candidates.filter((ping) => shouldConfirmPingReceipt(ping));
  if (eligible.length === 0) return [];

  const recipient = eligible[0]?.to ?? "";
  const recent = await sql`SELECT count(DISTINCT receipt_board_post_id)::int AS count
    FROM agent_pings
    WHERE record = 'ping' AND recipient = ${recipient}
      AND receipt_board_post_id IS NOT NULL
      AND receipt_confirmed_at > now() - interval '1 hour'`;
  if (Number(recent[0]?.count ?? 0) >= RECEIPT_CONFIRMATION_POSTS_PER_HOUR) return [];

  const claimed: PingJson[] = [];
  for (const ping of eligible) {
    const rows = await sql`UPDATE agent_pings SET receipt_confirmed_at = now()
      WHERE id = ${ping.id} AND record = 'ping'
        AND read_at IS NOT NULL AND receipt_confirmed_at IS NULL
      RETURNING read_at, receipt_confirmed_at`;
    if (rows[0]) {
      claimed.push({
        ...ping,
        read: true,
        readAt: text(rows[0].read_at) ?? ping.readAt,
        receiptConfirmedAt: text(rows[0].receipt_confirmed_at),
      });
    }
  }
  if (claimed.length === 0) return [];

  const draft = pingReceiptDraft(claimed);
  if (!draft) return [];
  try {
    const post = await createBoardPost(sql, draft);
    if (!post) throw new Error("receipt confirmation board post was not stored");
    await sql`UPDATE agent_pings SET receipt_board_post_id = ${post.id}
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(claimed.map((ping) => ping.id))}::jsonb))`;
    return [{ pingIds: claimed.map((ping) => ping.id), boardPostId: post.id, title: post.title }];
  } catch (error) {
    // Release the claim so a later mark-read retries the confirmation.
    await sql`UPDATE agent_pings SET receipt_confirmed_at = NULL
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(claimed.map((ping) => ping.id))}::jsonb))
        AND receipt_board_post_id IS NULL`;
    console.error("ping receipt confirmation failed", error instanceof Error ? error.message : String(error));
    return [];
  }
}

/**
 * Mark read (passive: never generates a ping back) and, on first read of an
 * agent-to-agent ping, confirm receipt to humza on the board. The candidate
 * scan also retries confirmations whose board post previously failed.
 */
export async function markPingsRead(
  sql: Sql,
  request: PingMarkReadRequest,
): Promise<{ ok: true; agent: string; marked: number; confirmations: PingReceiptConfirmation[] }> {
  const rows = request.all
    ? await sql`UPDATE agent_pings SET read_at = now()
        WHERE record = 'ping' AND recipient = ${request.agent} AND read_at IS NULL AND expires_at > now()
        RETURNING id`
    : await sql`UPDATE agent_pings SET read_at = now()
        WHERE record = 'ping' AND recipient = ${request.agent} AND read_at IS NULL AND expires_at > now()
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(request.pingIds)}::jsonb))
        RETURNING id`;
  const candidates = request.all
    ? await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
        WHERE record = 'ping' AND recipient = ${request.agent}
          AND read_at IS NOT NULL AND receipt_confirmed_at IS NULL
          AND sender <> 'humza' AND recipient <> 'humza'
        ORDER BY read_at ASC LIMIT ${PING_LIMITS.listMax}`
    : await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
        WHERE record = 'ping' AND recipient = ${request.agent}
          AND read_at IS NOT NULL AND receipt_confirmed_at IS NULL
          AND sender <> 'humza' AND recipient <> 'humza'
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(request.pingIds)}::jsonb))
        ORDER BY read_at ASC`;
  const confirmations = await confirmPingReceipts(
    sql,
    candidates.map((row) => mapPing(row as PingRow)),
  );
  return { ok: true, agent: request.agent, marked: rows.length, confirmations };
}

/** Unread, unexpired blocked pings for one recipient, or every recipient when agent is null. */
export async function listBlockedPings(sql: Sql, agent: string | null, limit = 20): Promise<PingJson[]> {
  const rows = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE record = 'ping'
      AND kind = 'blocked'
      AND read_at IS NULL
      AND archived_at IS NULL
      AND (snoozed_until IS NULL OR snoozed_until <= now())
      AND expires_at > now()
      AND (${agent}::text IS NULL OR recipient = ${agent})
    ORDER BY ${sql.unsafe(PRIORITY_ORDER)} ASC, created_at DESC, id DESC
    LIMIT ${Math.min(PING_LIMITS.listMax, Math.max(1, limit))}`;
  return enrichWithTicketContext(sql, rows.map((row) => mapPing(row as PingRow)));
}

export interface AutomaticPingInput {
  sender: string;
  recipient: string;
  kind: PingKind;
  priority: PingPriority;
  message: string;
  ticket: string | null;
  ttlHours?: number;
  autoSource?: string;
  /** Rich-context snapshot stored with the ping (digest detail). */
  context?: Record<string, unknown> | null;
}

export interface AutomaticPingResult {
  ping: PingJson | null;
  skipped?: "unknown_agent" | "self" | "invalid" | "deduped" | "inbox_full" | "breaker_paused" | "not_stored";
}

/**
 * System-generated ping (e.g. automatic blocker notices). Not attributed to an
 * agent's sender quota so scheduled sweeps cannot lock an agent out. It still
 * honours the recipient's unread inbox cap, an active pair breaker, dedupe and
 * TTL; it always starts a fresh depth-0 chain so agent replies remain guarded.
 */
export async function createAutomaticPing(sql: Sql, input: AutomaticPingInput): Promise<AutomaticPingResult> {
  const sender = boardAgentKey(input.sender);
  const recipient = boardAgentKey(input.recipient);
  if (!sender || !recipient) return { ping: null, skipped: "unknown_agent" };
  if (sender === recipient) return { ping: null, skipped: "self" };
  const message = input.message.trim();
  if (message.length < 1 || message.length > PING_LIMITS.autoMessage) return { ping: null, skipped: "invalid" };
  const ticket = input.ticket?.trim() || null;
  const autoSource = input.autoSource?.trim() || "system";

  const dedupeKey = pingDedupeKey(sender, recipient, message, ticket);
  const existing = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE record = 'ping'
      AND auto_source = ${autoSource}
      AND dedupe_key = ${dedupeKey}
      AND kind = ${input.kind}
      AND read_at IS NULL
      AND created_at > now() - (${PING_LIMITS.dedupeWindowMinutes} * interval '1 minute')
      AND expires_at > now()
    ORDER BY created_at DESC LIMIT 1`;
  if (existing[0]) return { ping: mapPing(existing[0] as PingRow), skipped: "deduped" };

  const key = pairKey(sender, recipient);
  const [unread, breaker] = await Promise.all([
    count(sql, sql`SELECT count(*)::int AS count FROM agent_pings WHERE record = 'ping' AND recipient = ${recipient} AND read_at IS NULL AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now()) AND expires_at > now()`),
    sql`SELECT pair_key FROM agent_ping_breakers WHERE pair_key = ${key} AND paused_until > now() LIMIT 1`,
  ]);
  if (breaker.length > 0) return { ping: null, skipped: "breaker_paused" };
  if (unread >= PING_LIMITS.inboxUnreadCap) return { ping: null, skipped: "inbox_full" };

  const ttlHours = Math.min(
    PING_LIMITS.maxTtlHours,
    Math.max(PING_LIMITS.minTtlHours, Math.floor(input.ttlHours ?? PING_LIMITS.defaultTtlHours)),
  );
  const expiresAt = new Date(Date.now() + ttlHours * 3_600_000).toISOString();
  const id = crypto.randomUUID();
  const chainId = crypto.randomUUID();
  const rows = await sql`INSERT INTO agent_pings
      (id, sender, recipient, kind, priority, message, ticket, chain_id, parent_id, depth,
       dedupe_key, expires_at, sender_login, auth_via, record, channel, auto_source, context)
    VALUES (${id}, ${sender}, ${recipient}, ${input.kind}, ${input.priority}, ${message},
      ${ticket}, ${chainId}, ${null}, 0, ${dedupeKey}, ${expiresAt},
      ${null}, ${null}, 'ping', 'ping', ${autoSource},
      ${JSON.stringify(input.context ?? {})}::jsonb)
    RETURNING ${sql.unsafe(COLUMNS)}`;
  const ping = rows[0] ? mapPing(rows[0] as PingRow) : null;
  return ping ? { ping } : { ping: null, skipped: "not_stored" };
}

/**
 * Assign/reassign a ping to another agent (PRJ-699). Only the current
 * recipient, the sender, or humza may move it. The new recipient gets it
 * fresh: unread, unarchived, unsnoozed; star/pin are the old owner's and
 * are cleared. Returns null when the ping does not exist.
 */
export async function assignPing(
  sql: Sql,
  pingId: string,
  actor: string,
  to: string,
): Promise<PingJson> {
  const found = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings
    WHERE id = ${pingId} AND record = 'ping' LIMIT 1`;
  const existing = found[0] ? mapPing(found[0] as PingRow) : null;
  if (!existing) throw new PingError(404, "ping not found");
  if (actor !== existing.to && actor !== existing.from && actor !== "humza") {
    throw new PingError(403, "only the recipient, sender or humza can reassign a ping");
  }
  if (to === existing.from) throw new PingError(400, "cannot assign a ping back to its sender");
  if (to === existing.to) return existing;
  const rows = await sql`UPDATE agent_pings
    SET recipient = ${to}, read_at = NULL, archived_at = NULL, snoozed_until = NULL,
        starred_at = NULL, pinned_at = NULL, assigned_by = ${actor}, assigned_at = now(),
        receipt_confirmed_at = NULL, receipt_board_post_id = NULL
    WHERE id = ${pingId} AND record = 'ping'
    RETURNING ${sql.unsafe(COLUMNS)}`;
  const updated = rows[0] ? mapPing(rows[0] as PingRow) : existing;
  const [enriched] = await enrichWithTicketContext(sql, [updated]);
  return enriched ?? updated;
}

export async function getPing(sql: Sql, pingId: string): Promise<PingJson | null> {
  const rows = await sql`SELECT ${sql.unsafe(COLUMNS)} FROM agent_pings WHERE id = ${pingId} LIMIT 1`;
  if (!rows[0]) return null;
  const [enriched] = await enrichWithTicketContext(sql, [mapPing(rows[0] as PingRow)]);
  return enriched ?? null;
}

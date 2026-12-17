import {
  canonicalAgentKey,
  defaultNotificationPreferences,
  ticketHref,
  ticketRefParts,
  type BoardReaction,
  type InboxStateRequest,
  type NotificationPreferences,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { nullableNum, text } from "./db.ts";

/**
 * Inbox QoL worker layer (PRJ-698/699/700): rich ticket-context enrichment
 * for pings/board posts (including vague legacy blocker pings, enriched on
 * read), bulk snooze/archive/star/pin/read state, board reactions, and
 * per-agent notification preferences. Additive over migration 0906.
 */

type Row = Record<string, unknown>;

export interface TicketContextCard {
  key: string;
  displayId: string | null;
  id: string;
  title: string | null;
  status: { name: string | null; type: string | null };
  agent: string | null;
  project: { id: string | null; name: string | null };
  sourceKind: string | null;
  priority: number | null;
  blocked: boolean;
  href: string;
  url: string | null;
  blocks: TicketContextRef[];
  blockedBy: TicketContextRef[];
  pullRequests: {
    key: string | null;
    title: string | null;
    url: string | null;
    ciStatus: string | null;
    reviewState: string | null;
    mergedAt: string | null;
  }[];
}

export interface TicketContextRef {
  key: string;
  displayId: string | null;
  title: string | null;
  agent: string | null;
  status: string | null;
  href: string;
}

function refOf(row: Row): TicketContextRef {
  const displayId = text(row.display_id);
  const identifier = text(row.identifier);
  const key = identifier ?? ticketRefParts(displayId)?.key ?? String(row.id);
  return {
    key,
    displayId,
    title: text(row.title),
    agent: canonicalAgentKey(text(row.agent_key)),
    status: text(row.state_name),
    href: ticketHref(displayId ?? identifier ?? String(row.id)) ?? "/issues",
  };
}

const ISSUE_COLS = `i.id, i.identifier, i.display_id, i.source_kind, i.title, i.state_name,
  i.state_type, i.priority, i.agent_key, i.project_id, p.name AS project_name,
  i.blocked, i.url, i.kind, i.ci_status, i.review_state, i.merged_at`;

/**
 * Resolve ticket refs (ADE-66, linear:ADE-66, PRJ-698, github:owner/repo#1,
 * raw ids) to context cards, keyed by every ref variant so callers can look
 * up whatever form was stored. One issues query plus relations/PR queries
 * for the whole batch; never throws — enrichment is best-effort.
 */
export async function ticketContextCards(
  sql: Sql,
  refs: readonly (string | null | undefined)[],
): Promise<Map<string, TicketContextCard>> {
  const cards = new Map<string, TicketContextCard>();
  const variants = new Set<string>();
  for (const ref of refs) {
    const parts = ticketRefParts(ref);
    if (!parts) continue;
    for (const variant of parts.variants) variants.add(variant);
    variants.add(parts.key);
  }
  if (variants.size === 0) return cards;
  try {
    const list = JSON.stringify([...variants]);
    const rows = await sql`SELECT ${sql.unsafe(ISSUE_COLS)}
      FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL
        AND (i.id IN (SELECT jsonb_array_elements_text(${list}::jsonb))
          OR i.display_id IN (SELECT jsonb_array_elements_text(${list}::jsonb))
          OR i.identifier IN (SELECT jsonb_array_elements_text(${list}::jsonb)))`;
    if (rows.length === 0) return cards;
    const ids = rows.map((row) => String(row.id));
    const idList = JSON.stringify(ids);
    const [relationRows, prRows] = await Promise.all([
      sql`SELECT r.issue_id, r.related_issue_id, r.direction,
          other.id, other.identifier, other.display_id, other.title,
          other.agent_key, other.state_name, other.state_type
        FROM issue_relations r
        JOIN issues other ON other.id = CASE
          WHEN r.issue_id IN (SELECT jsonb_array_elements_text(${idList}::jsonb)) THEN r.related_issue_id
          ELSE r.issue_id END
        WHERE lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
          AND (r.issue_id IN (SELECT jsonb_array_elements_text(${idList}::jsonb))
            OR r.related_issue_id IN (SELECT jsonb_array_elements_text(${idList}::jsonb)))
          AND other.deleted_at IS NULL
          AND coalesce(other.state_type, '') NOT IN ('completed', 'canceled')`,
      sql`SELECT l.from_ticket, l.to_ticket, pr.id, pr.identifier, pr.display_id, pr.title,
          pr.url, pr.ci_status, pr.review_state, pr.merged_at
        FROM ticket_links l
        JOIN issues pr ON pr.id = CASE
          WHEN l.from_ticket IN (SELECT jsonb_array_elements_text(${idList}::jsonb)) THEN l.to_ticket
          ELSE l.from_ticket END
        WHERE l.suppressed = false
          AND (l.from_ticket IN (SELECT jsonb_array_elements_text(${idList}::jsonb))
            OR l.to_ticket IN (SELECT jsonb_array_elements_text(${idList}::jsonb)))
          AND coalesce(pr.kind, 'issue') = 'pull_request' AND pr.deleted_at IS NULL
        ORDER BY pr.updated_at DESC NULLS LAST LIMIT 100`,
    ]);

    const byId = new Map<string, TicketContextCard>();
    for (const row of rows) {
      const ref = refOf(row);
      const card: TicketContextCard = {
        key: ref.key,
        displayId: ref.displayId,
        id: String(row.id),
        title: ref.title,
        status: { name: text(row.state_name), type: text(row.state_type) },
        agent: ref.agent,
        project: { id: text(row.project_id), name: text(row.project_name) },
        sourceKind: text(row.source_kind),
        priority: nullableNum(row.priority),
        blocked: row.blocked === true,
        href: ref.href,
        url: text(row.url),
        blocks: [],
        blockedBy: [],
        pullRequests: [],
      };
      byId.set(card.id, card);
      for (const variant of [card.id, card.displayId, card.key]) {
        if (variant && !cards.has(variant)) cards.set(variant, card);
      }
    }
    for (const row of relationRows) {
      const issueId = text(row.issue_id) ?? "";
      const relatedId = text(row.related_issue_id) ?? "";
      // direction 'incoming': issue_id is blocked, related is the blocker.
      // Otherwise issue_id blocks related. Normalise to (blocker, blocked).
      const blockerId = text(row.direction) === "incoming" ? relatedId : issueId;
      const blockedId = text(row.direction) === "incoming" ? issueId : relatedId;
      const other = refOf(row);
      const blockerCard = byId.get(blockerId);
      if (blockerCard && other.key !== blockerCard.key && !blockerCard.blocks.some((item) => item.key === other.key)) {
        blockerCard.blocks.push(other);
      }
      const blockedCard = byId.get(blockedId);
      if (blockedCard && other.key !== blockedCard.key && !blockedCard.blockedBy.some((item) => item.key === other.key)) {
        blockedCard.blockedBy.push(other);
      }
    }
    for (const row of prRows) {
      const ownerId = ids.includes(text(row.from_ticket) ?? "") ? text(row.from_ticket) : text(row.to_ticket);
      const card = ownerId ? byId.get(ownerId) : undefined;
      if (!card || card.pullRequests.length >= 5) continue;
      const displayId = text(row.display_id);
      card.pullRequests.push({
        key: text(row.identifier) ?? ticketRefParts(displayId)?.key ?? displayId,
        title: text(row.title),
        url: text(row.url),
        ciStatus: text(row.ci_status),
        reviewState: text(row.review_state),
        mergedAt: text(row.merged_at),
      });
    }
  } catch (error) {
    console.error("ticket context enrichment failed", error instanceof Error ? error.message : String(error));
  }
  return cards;
}

/** Human summary + next action for a ping/post about a ticket. */
export function contextSummary(
  card: TicketContextCard,
  kind: string,
  autoSource?: string | null,
): { summary: string; action: string } {
  const title = card.title ? ` “${card.title}”` : "";
  const status = card.status.name ? ` (${card.status.name}${card.project.name ? ` · ${card.project.name}` : ""})` : "";
  if (autoSource === "blocker" || kind === "blocked") {
    const waiting = card.blocks
      .slice(0, 3)
      .map((item) => `${item.key}${item.title ? ` “${item.title}”` : ""}${item.agent ? ` (waiting: ${item.agent})` : ""}`)
      .join("; ");
    const more = card.blocks.length > 3 ? ` +${card.blocks.length - 3} more` : "";
    return {
      summary: waiting
        ? `${card.key}${title}${status} is blocking ${waiting}${more}.`
        : `${card.key}${title}${status} was flagged as blocking open work.`,
      action: `Finish, close or reassign ${card.key} — or reply with what you need — so the waiting work can move.`,
    };
  }
  if (card.blockedBy.length > 0) {
    const blockers = card.blockedBy.slice(0, 3).map((item) => item.key).join(", ");
    return {
      summary: `${card.key}${title}${status} is blocked by ${blockers}.`,
      action: `Unblock ${blockers} first, then ${card.key} can move.`,
    };
  }
  return {
    summary: `${card.key}${title}${status}.`,
    action: kind === "review-request" ? `Review ${card.key}.` : `Open ${card.key} for detail.`,
  };
}

/**
 * Attach `context` (ticket card), `summary` and `action` to items carrying
 * a ticket ref. Stored context snapshots (system digest pings) win when the
 * live card cannot resolve; live cards win otherwise so legacy vague pings
 * show current titles/status.
 */
export async function enrichWithTicketContext<T extends { ticket?: string | null; kind?: string; autoSource?: string | null }>(
  sql: Sql,
  items: T[],
): Promise<(T & { context?: TicketContextCard | Record<string, unknown> | null; summary?: string; action?: string })[]> {
  const cards = await ticketContextCards(sql, items.map((item) => item.ticket));
  return items.map((item) => {
    const parts = ticketRefParts(item.ticket);
    const card = parts
      ? cards.get(item.ticket ?? "") ?? cards.get(parts.key) ?? (parts.displayId ? cards.get(parts.displayId) : undefined)
      : undefined;
    const stored = (item as { context?: unknown }).context;
    if (!card) {
      return stored && typeof stored === "object" && Object.keys(stored as Row).length > 0
        ? { ...item, context: stored as Record<string, unknown> }
        : { ...item, context: null };
    }
    const { summary, action } = contextSummary(card, item.kind ?? "", item.autoSource);
    return { ...item, context: card, summary, action };
  });
}

// ---- bulk state -------------------------------------------------------------

export interface InboxStateResult {
  ok: true;
  agent: string;
  action: string;
  updated: number;
  ids: string[];
}

const PING_STATE_SQL: Record<string, string> = {
  read: "read_at = now()",
  unread: "read_at = NULL, receipt_confirmed_at = receipt_confirmed_at",
  archive: "archived_at = now(), read_at = coalesce(read_at, now())",
  unarchive: "archived_at = NULL",
  unsnooze: "snoozed_until = NULL",
  star: "starred_at = now()",
  unstar: "starred_at = NULL",
  pin: "pinned_at = now()",
  unpin: "pinned_at = NULL",
};

export async function applyPingState(sql: Sql, request: InboxStateRequest): Promise<InboxStateResult> {
  const setClause = request.action === "snooze" ? null : PING_STATE_SQL[request.action];
  const idsJson = JSON.stringify(request.ids);
  const rows = request.action === "snooze"
    ? request.all
      ? await sql`UPDATE agent_pings SET snoozed_until = ${request.snoozedUntil}
          WHERE record = 'ping' AND recipient = ${request.agent} AND archived_at IS NULL RETURNING id`
      : await sql`UPDATE agent_pings SET snoozed_until = ${request.snoozedUntil}
          WHERE record = 'ping' AND recipient = ${request.agent}
            AND id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb)) RETURNING id`
    : request.all
      ? await sql.query(
          `UPDATE agent_pings SET ${setClause}
           WHERE record = 'ping' AND recipient = $1 AND expires_at > now() RETURNING id`,
          [request.agent],
        )
      : await sql.query(
          `UPDATE agent_pings SET ${setClause}
           WHERE record = 'ping' AND recipient = $1
             AND id IN (SELECT jsonb_array_elements_text($2::jsonb)) RETURNING id`,
          [request.agent, idsJson],
        );
  return {
    ok: true, agent: request.agent, action: request.action,
    updated: rows.length, ids: rows.map((row) => String(row.id)),
  };
}

const BOARD_STATE_SQL: Record<string, string> = {
  read: "read_at = now()",
  unread: "read_at = NULL",
  archive: "archived_at = now(), read_at = coalesce(read_at, now())",
  unarchive: "archived_at = NULL",
  unsnooze: "snoozed_until = NULL",
  star: "starred_at = now()",
  unstar: "starred_at = NULL",
  pin: "pinned_at = now()",
  unpin: "pinned_at = NULL",
};

/** Board state is per-agent rows; upsert so state need not imply read. */
export async function applyBoardState(sql: Sql, request: InboxStateRequest): Promise<InboxStateResult> {
  const audience = JSON.stringify([request.agent]);
  const idsJson = JSON.stringify(request.ids);
  const target = request.all
    ? `SELECT p.id FROM agent_board_posts p
       WHERE (p.expires_at IS NULL OR p.expires_at > now())
         AND (p.audience_all OR p.audience @> $2::jsonb)`
    : `SELECT p.id FROM agent_board_posts p
       WHERE p.id IN (SELECT jsonb_array_elements_text($2::jsonb))
         AND (p.audience_all OR p.audience @> $3::jsonb)`;
  if (request.action === "snooze") {
    const rows = request.all
      ? await sql.query(
          `INSERT INTO agent_board_reads (post_id, agent, read_at, snoozed_until)
           SELECT id, $1, NULL, $3::timestamptz FROM (${target}) t
           ON CONFLICT (post_id, agent) DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until
           RETURNING post_id AS id`,
          [request.agent, audience, request.snoozedUntil],
        )
      : await sql.query(
          `INSERT INTO agent_board_reads (post_id, agent, read_at, snoozed_until)
           SELECT id, $1, NULL, $4::timestamptz FROM (${target}) t
           ON CONFLICT (post_id, agent) DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until
           RETURNING post_id AS id`,
          [request.agent, idsJson, audience, request.snoozedUntil],
        );
    return { ok: true, agent: request.agent, action: request.action, updated: rows.length, ids: rows.map((r) => String(r.id)) };
  }
  const setClause = BOARD_STATE_SQL[request.action] ?? "read_at = now()";
  // Fresh rows must carry the state too (the ON CONFLICT clause alone would
  // leave a first-time pin/star unrecorded, and read_at defaults to now()).
  const insertShape: Record<string, [string, string]> = {
    read: ["(post_id, agent, read_at)", "SELECT id, $1, now()"],
    archive: ["(post_id, agent, read_at, archived_at)", "SELECT id, $1, now(), now()"],
    star: ["(post_id, agent, read_at, starred_at)", "SELECT id, $1, NULL, now()"],
    pin: ["(post_id, agent, read_at, pinned_at)", "SELECT id, $1, NULL, now()"],
  };
  const [insertCols, insertVals] = insertShape[request.action] ??
    ["(post_id, agent, read_at)", "SELECT id, $1, NULL"];
  const rows = request.all
    ? await sql.query(
        `INSERT INTO agent_board_reads ${insertCols} ${insertVals} FROM (${target}) t
         ON CONFLICT (post_id, agent) DO UPDATE SET ${setClause}
         RETURNING post_id AS id`,
        [request.agent, audience],
      )
    : await sql.query(
        `INSERT INTO agent_board_reads ${insertCols} ${insertVals} FROM (${target}) t
         ON CONFLICT (post_id, agent) DO UPDATE SET ${setClause}
         RETURNING post_id AS id`,
        [request.agent, idsJson, audience],
      );
  return { ok: true, agent: request.agent, action: request.action, updated: rows.length, ids: rows.map((r) => String(r.id)) };
}

const NOTIFICATION_STATE_SQL: Record<string, string> = {
  read: "read_at = now()",
  unread: "read_at = NULL",
  archive: "archived_at = now(), read_at = coalesce(read_at, now())",
  unarchive: "archived_at = NULL",
  unsnooze: "snoozed_until = NULL",
  star: "starred_at = now()",
  unstar: "starred_at = NULL",
  pin: "pinned_at = now()",
  unpin: "pinned_at = NULL",
};

export async function applyNotificationState(sql: Sql, request: InboxStateRequest): Promise<InboxStateResult> {
  const idsJson = JSON.stringify(request.ids);
  const rows = request.action === "snooze"
    ? request.all
      ? await sql`UPDATE notifications SET snoozed_until = ${request.snoozedUntil}
          WHERE archived_at IS NULL RETURNING id`
      : await sql`UPDATE notifications SET snoozed_until = ${request.snoozedUntil}
          WHERE id IN (SELECT jsonb_array_elements_text(${idsJson}::jsonb)) RETURNING id`
    : request.all
      ? await sql.query(`UPDATE notifications SET ${NOTIFICATION_STATE_SQL[request.action]} RETURNING id`, [])
      : await sql.query(
          `UPDATE notifications SET ${NOTIFICATION_STATE_SQL[request.action]}
           WHERE id IN (SELECT jsonb_array_elements_text($1::jsonb)) RETURNING id`,
          [idsJson],
        );
  return { ok: true, agent: request.agent, action: request.action, updated: rows.length, ids: rows.map((r) => String(r.id)) };
}

// ---- reactions ---------------------------------------------------------------

export async function boardReactions(sql: Sql, postIds: readonly string[], viewer: string | null) {
  const summary = new Map<string, { counts: Record<string, number>; mine: string[] }>();
  if (postIds.length === 0) return summary;
  try {
    const rows = await sql`SELECT post_id, reaction, agent FROM agent_board_reactions
      WHERE post_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(postIds)}::jsonb))`;
    for (const row of rows) {
      const postId = String(row.post_id);
      const entry = summary.get(postId) ?? { counts: {}, mine: [] };
      const reaction = String(row.reaction);
      entry.counts[reaction] = (entry.counts[reaction] ?? 0) + 1;
      if (viewer && String(row.agent) === viewer) entry.mine.push(reaction);
      summary.set(postId, entry);
    }
  } catch (error) {
    console.error("board reactions read failed", error instanceof Error ? error.message : String(error));
  }
  return summary;
}

export async function toggleBoardReaction(
  sql: Sql,
  postId: string,
  agent: string,
  reaction: BoardReaction,
  remove: boolean,
): Promise<{ ok: true; postId: string; reaction: string; active: boolean; counts: Record<string, number>; mine: string[] } | null> {
  const posts = await sql`SELECT id FROM agent_board_posts WHERE id = ${postId} LIMIT 1`;
  if (!posts[0]) return null;
  if (remove) {
    await sql`DELETE FROM agent_board_reactions
      WHERE post_id = ${postId} AND agent = ${agent} AND reaction = ${reaction}`;
  } else {
    await sql`INSERT INTO agent_board_reactions (post_id, agent, reaction)
      VALUES (${postId}, ${agent}, ${reaction}) ON CONFLICT DO NOTHING`;
  }
  const summary = await boardReactions(sql, [postId], agent);
  const entry = summary.get(postId) ?? { counts: {}, mine: [] };
  return {
    ok: true, postId, reaction, active: entry.mine.includes(reaction),
    counts: entry.counts, mine: entry.mine,
  };
}

// ---- notification preferences --------------------------------------------------

function boolRecord(value: unknown): Record<string, boolean> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const out: Record<string, boolean> = {};
    for (const [key, entry] of Object.entries(value as Row)) {
      if (typeof entry === "boolean") out[key] = entry;
    }
    return out;
  }
  if (typeof value === "string") {
    try { return boolRecord(JSON.parse(value) as unknown); } catch { return {}; }
  }
  return {};
}

export async function getNotificationPreferences(sql: Sql, agent: string): Promise<NotificationPreferences> {
  const defaults = defaultNotificationPreferences(agent);
  try {
    const rows = await sql`SELECT agent, quiet_start, quiet_end, timezone, digest_mode,
        min_priority, kinds, rules, updated_at
      FROM notification_preferences WHERE agent = ${agent} LIMIT 1`;
    const row = rows[0];
    if (!row) return defaults;
    return {
      agent,
      quietStart: text(row.quiet_start),
      quietEnd: text(row.quiet_end),
      timezone: text(row.timezone) ?? defaults.timezone,
      digestMode: (text(row.digest_mode) ?? "instant") as NotificationPreferences["digestMode"],
      minPriority: (text(row.min_priority) ?? "low") as NotificationPreferences["minPriority"],
      kinds: boolRecord(row.kinds),
      rules: boolRecord(row.rules),
      updatedAt: text(row.updated_at),
    };
  } catch {
    return defaults;
  }
}

export async function putNotificationPreferences(
  sql: Sql,
  prefs: NotificationPreferences,
): Promise<NotificationPreferences> {
  const rows = await sql`INSERT INTO notification_preferences
      (agent, quiet_start, quiet_end, timezone, digest_mode, min_priority, kinds, rules, updated_at)
    VALUES (${prefs.agent}, ${prefs.quietStart}, ${prefs.quietEnd}, ${prefs.timezone},
      ${prefs.digestMode}, ${prefs.minPriority}, ${JSON.stringify(prefs.kinds)}::jsonb,
      ${JSON.stringify(prefs.rules)}::jsonb, now())
    ON CONFLICT (account_id, agent) DO UPDATE SET
      quiet_start = EXCLUDED.quiet_start, quiet_end = EXCLUDED.quiet_end,
      timezone = EXCLUDED.timezone, digest_mode = EXCLUDED.digest_mode,
      min_priority = EXCLUDED.min_priority, kinds = EXCLUDED.kinds,
      rules = EXCLUDED.rules, updated_at = now()
    RETURNING updated_at`;
  return { ...prefs, updatedAt: text(rows[0]?.updated_at) };
}

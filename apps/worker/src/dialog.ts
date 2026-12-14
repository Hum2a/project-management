import type { AgentAuth, DialogDraft, DialogListQuery } from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { PING_COLUMNS, PingError, mapPing, type PingJson, type PingRow } from "./pings.ts";

export interface DialogMessage extends PingJson {
  type: "ping" | "log";
}

function asDialog(row: PingRow, deduped = false): DialogMessage {
  const ping = mapPing(row);
  return { ...ping, type: ping.record, ...(deduped ? { deduped: true } : {}) };
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code?: unknown }).code) : "";
  const message = error instanceof Error ? error.message : "";
  return code === "23505" || message.includes("agent_pings_external_ref_idx");
}

/**
 * Append a dialog row per recipient. No ping guards: this does not notify,
 * rate-limit, or trip the breaker. externalRef dedupes forever per sender
 * and recipient and returns the stored row.
 */
export async function createDialog(
  sql: Sql,
  draft: DialogDraft,
  auth?: AgentAuth,
): Promise<{ messages: DialogMessage[]; rejected: { to: string; status: number; error: string }[] }> {
  let chainId = draft.threadRef ?? crypto.randomUUID();
  let parentId: string | null = null;
  let depth = 0;

  if (draft.replyTo) {
    const parents = await sql`SELECT chain_id, depth FROM agent_pings WHERE id = ${draft.replyTo} LIMIT 1`;
    const parent = parents[0] as { chain_id?: unknown; depth?: unknown } | undefined;
    if (!parent) throw new PingError(404, "replyTo message not found");
    chainId = text(parent.chain_id) ?? chainId;
    depth = Number(parent.depth ?? 0) + 1;
    parentId = draft.replyTo;
  }

  const messages: DialogMessage[] = [];
  for (const recipient of draft.recipients) {
    if (draft.externalRef) {
      const existing = await sql`SELECT ${sql.unsafe(PING_COLUMNS)} FROM agent_pings
        WHERE record = 'log' AND sender = ${draft.sender} AND recipient = ${recipient} AND external_ref = ${draft.externalRef}
        LIMIT 1`;
      if (existing[0]) {
        messages.push(asDialog(existing[0] as PingRow, true));
        continue;
      }
    }

    const id = crypto.randomUUID();
    const dedupeKey = draft.externalRef ? `log|${draft.sender}→${recipient}|${draft.externalRef}` : `log|${id}`;
    try {
      const rows = await sql`INSERT INTO agent_pings
          (id, sender, recipient, kind, priority, message, ticket, chain_id, parent_id, depth,
           dedupe_key, expires_at, sender_login, auth_via, record, channel, external_ref)
        VALUES (${id}, ${draft.sender}, ${recipient}, 'log', 'normal', ${draft.message},
          ${draft.ticket}, ${chainId}, ${parentId}, ${depth}, ${dedupeKey}, ${null},
          ${auth?.login ?? null}, ${auth?.via ?? null}, 'log', ${draft.channel}, ${draft.externalRef})
        RETURNING ${sql.unsafe(PING_COLUMNS)}`;
      if (rows[0]) messages.push(asDialog(rows[0] as PingRow));
    } catch (error) {
      if (!draft.externalRef || !isUniqueViolation(error)) throw error;
      const existing = await sql`SELECT ${sql.unsafe(PING_COLUMNS)} FROM agent_pings
        WHERE record = 'log' AND sender = ${draft.sender} AND recipient = ${recipient} AND external_ref = ${draft.externalRef}
        LIMIT 1`;
      if (!existing[0]) throw error;
      messages.push(asDialog(existing[0] as PingRow, true));
    }
  }

  return { messages, rejected: [] };
}

/**
 * Pings and dialog logs in one timeline. Expired pings stay. The page is the
 * newest `limit` rows, oldest-first inside the page. `next` is a cursor for
 * the older page.
 */
export async function listDialog(
  sql: Sql,
  query: DialogListQuery,
): Promise<{ messages: DialogMessage[]; next: string | null; filters: Record<string, unknown> }> {
  if (query.cursor) {
    const found = await sql`SELECT id FROM agent_pings WHERE id = ${query.cursor} LIMIT 1`;
    if (!found[0]) throw new PingError(400, "invalid cursor");
  }
  const betweenA = query.between?.[0] ?? null;
  const betweenB = query.between?.[1] ?? null;
  const rows = await sql`SELECT ${sql.unsafe(PING_COLUMNS)} FROM agent_pings
    WHERE (${query.agent}::text IS NULL OR sender = ${query.agent} OR recipient = ${query.agent})
      AND (${betweenA}::text IS NULL OR (
        (sender = ${betweenA} AND recipient = ${betweenB}) OR (sender = ${betweenB} AND recipient = ${betweenA})
      ))
      AND (${query.ticket}::text IS NULL OR ticket = ${query.ticket})
      AND (${query.channel}::text IS NULL OR channel = ${query.channel}
        OR (${query.channel} = 'ping' AND record = 'ping' AND channel IS NULL))
      AND (${query.since}::timestamptz IS NULL OR created_at >= ${query.since}::timestamptz)
      AND (${query.cursor}::text IS NULL
        OR created_at < (SELECT created_at FROM agent_pings WHERE id = ${query.cursor})
        OR (created_at = (SELECT created_at FROM agent_pings WHERE id = ${query.cursor}) AND id < ${query.cursor}))
    ORDER BY created_at DESC, id DESC
    LIMIT ${query.limit + 1}`;
  const page = rows.slice(0, query.limit).map((row) => asDialog(row as PingRow));
  const oldest = page[page.length - 1];
  const next = rows.length > query.limit && oldest ? oldest.id : null;
  page.reverse();
  return {
    messages: page,
    next,
    filters: {
      agent: query.agent,
      between: query.between,
      ticket: query.ticket,
      channel: query.channel,
      since: query.since,
    },
  };
}

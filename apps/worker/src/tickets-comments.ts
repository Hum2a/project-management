import {
  TICKET_STATE,
  ticketCategory,
  TICKET_TYPE_GROUPS,
  applyFieldset,
  canonicalAgentKey,
  fieldsetEcho,
  updatedAtMatches,
  csvCell,
  parseTicketKey,
  parseTicketRef,
  linearImportDraft,
  pendingImportDraft,
  ticketKey,
  ticketLabels,
  ticketMentions,
  classifyTicketRef,
  ticketRefParts,
  ticketPriorityLabel,
  type ParsedFieldset,
  type TicketDraft,
  type TicketLink,
  type TicketListQuery,
  type TicketPatch,
  type TicketStatus,
} from "@pm/core";
import type { AgentAuth } from "./agent-auth.ts";
import { attachmentsForIssue } from "./attachments.ts";
import { createBoardPost } from "./board.ts";
import { OWNER_ACCOUNT, currentAccount } from "./account-scope.ts";
import { nullableNum, num, runStatements, text, type Sql } from "./db.ts";

/**
 * Native ids are globally unique primary keys. The owner keeps the original
 * `projects:PRJ-1` form; other accounts carry their account id, so every
 * account can have its own PRJ-1. Lookups go by number/display_id, which
 * row-level security already limits to the current account.
 */
import { assertProjectWriteAllowed, projectSlugOfTicket } from "./project-restrictions.ts";
import { attachFamily, attachLinks, attachParents, attachRelations, eventStatement, mapTicket, notifyWatchers, TICKET_SELECT, TicketError, TICKET_SITE, type TicketActivityJson, type TicketCommentJson, type TicketJson } from "./tickets-shared.ts";

/** Ticket comments/activity (PRJ-755). */
function commentJson(key: string, comment: Record<string, unknown>): TicketCommentJson {
  const body = text(comment.body) ?? "";
  const createdAt = text(comment.created_at);
  const updatedAt = text(comment.updated_at);
  return {
    id: String(comment.id),
    key,
    body,
    authorAgent: text(comment.author_agent) ?? text(comment.user_name),
    authorLogin: text(comment.author_login),
    mentions: ticketMentions(body),
    createdAt,
    updatedAt,
    edited: Boolean(createdAt && updatedAt && updatedAt > createdAt),
  };
}

export async function getTicket(
  sql: Sql,
  number: number,
  options: { includeDeleted?: boolean } = {},
): Promise<TicketJson | null> {
  const rows = await sql.query(`${TICKET_SELECT} WHERE n.number = $1`, [number]);
  const row = rows[0];
  if (!row) return null;
  const [ticket] = await attachLinks(sql, await attachRelations(sql, [mapTicket(row)]));
  if (!ticket) return null;
  if (ticket.deletedAt && !options.includeDeleted) return null;
  await attachFamily(sql, ticket);
  const comments = await sql`SELECT id, body, user_name, author_agent, author_login, created_at, updated_at
    FROM comments WHERE issue_id = ${ticket.id} AND deleted_at IS NULL ORDER BY created_at ASC`;
  ticket.comments = comments.map((comment) => commentJson(ticket.key, comment));
  // Uploaded files (PRJ-631): ticket-level list plus per-comment files.
  const files = await attachmentsForIssue(sql, ticket.id).catch(() => []);
  ticket.attachments = files;
  for (const comment of ticket.comments) {
    comment.attachments = files.filter((file) => file.commentId === comment.id);
  }
  return ticket;
}

export async function listTicketComments(sql: Sql, number: number): Promise<TicketCommentJson[] | null> {
  const ticket = await getTicket(sql, number);
  return ticket ? (ticket.comments ?? []) : null;
}

export async function listTicketActivity(sql: Sql, number: number): Promise<TicketActivityJson[] | null> {
  const ticket = await getTicket(sql, number, { includeDeleted: true });
  if (!ticket) return null;
  const rows = await sql`SELECT id, event_type, occurred_at, actor_name, payload
    FROM issue_events WHERE issue_id = ${ticket.id} ORDER BY occurred_at ASC, id ASC LIMIT 200`;
  return rows.map((row) => ({
    id: String(row.id),
    type: text(row.event_type) ?? "updated",
    actorAgent: text(row.actor_name),
    occurredAt: text(row.occurred_at),
    payload: row.payload ?? {},
  }));
}


export async function addTicketComment(
  sql: Sql,
  number: number,
  body: string,
  auth: AgentAuth,
): Promise<TicketCommentJson> {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  await assertProjectWriteAllowed(sql, {
    projectSlug: projectSlugOfTicket(existing.project),
    agent: auth.agent,
    action: "ticket.comment",
    route: "POST /api/tickets/:key/comments",
    ticketKey: existing.key,
  });
  const id = `projects:comment:${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const mentions = ticketMentions(body);
  await runStatements(sql, [
    {
      text: `INSERT INTO comments (id, issue_id, body, user_id, user_name, url, created_at, updated_at, raw, source_id, source_kind, external_id, author_agent, author_login)
        VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz, $8::jsonb, 'projects', 'projects', $1, $5, $9)`,
      params: [
        id, existing.id, body, `projects:agent:${auth.agent}`, auth.person?.name || auth.agent, existing.url, now,
        JSON.stringify({ native: true, authorAgent: auth.agent, authorLogin: auth.login, authVia: auth.via, person: auth.person ?? null }),
        auth.login,
      ],
    },
    {
      text: `UPDATE issues SET updated_at = $2::timestamptz, synced_at = now() WHERE id = $1`,
      params: [existing.id, now],
    },
    {
      text: `UPDATE native_tickets SET updated_at = $2::timestamptz WHERE issue_id = $1`,
      params: [existing.id, now],
    },
    eventStatement(existing.id, "comment", now, auth.agent, {
      commentId: id, body, mentions, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await notifyWatchers(
    sql, auth, existing, [...existing.watchers, ...mentions],
    `${auth.agent} commented on ${existing.key}: ${existing.title}`,
    `${auth.agent} commented on [${existing.key}](${existing.url}):\n\n${body}`,
  );
  return {
    id, key: existing.key, body, authorAgent: auth.agent, authorLogin: auth.login,
    mentions, createdAt: now, updatedAt: now, edited: false,
  };
}

/**
 * Comment on any unified issue (PRJ-704): a Projects comment stored
 * against a Linear/GitHub/native issue row, so a decision on your own
 * linked ticket is recorded where the work lives instead of becoming
 * a self-ping. It does NOT write back to Linear/GitHub; the comment is
 * visible in Projects issue detail/comments/activity. @agent mentions
 * (and the issue's agent, when it is not the author) get a board post.
 */
export async function addIssueComment(
  sql: Sql,
  ref: string,
  body: string,
  auth: AgentAuth,
): Promise<{ id: string; issueId: string; key: string; body: string; authorAgent: string; mentions: string[]; createdAt: string; recordedOn: string }> {
  const classified = classifyTicketRef(ref);
  const variants = [...new Set([
    ref.trim(),
    classified.issueId,
    classified.key,
    ...(ticketRefParts(ref)?.variants ?? []),
  ].filter((value): value is string => Boolean(value)))];
  const found = await sql.query(
    `SELECT id, identifier, display_id, title, url, agent_key, source_kind
     FROM issues
     WHERE deleted_at IS NULL AND (id = ANY($1::text[]) OR identifier = ANY($1::text[]) OR display_id = ANY($1::text[]))
     ORDER BY CASE WHEN display_id = ANY($1::text[]) THEN 0 WHEN identifier = ANY($1::text[]) THEN 1 ELSE 2 END
     LIMIT 1`,
    [variants],
  );
  const issue = found[0] as Record<string, unknown> | undefined;
  if (!issue) throw new TicketError(404, "not found");
  const issueId = String(issue.id);
  const key = classified.key ?? text(issue.identifier) ?? text(issue.display_id) ?? issueId;
  const id = `projects:comment:${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const mentions = ticketMentions(body);
  const url = text(issue.url) ?? `${TICKET_SITE}/issues/${encodeURIComponent(key)}`;
  await runStatements(sql, [
    {
      text: `INSERT INTO comments (id, issue_id, body, user_id, user_name, url, created_at, updated_at, raw, source_id, source_kind, external_id, author_agent, author_login)
        VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz, $8::jsonb, 'projects', 'projects', $1, $5, $9)`,
      params: [
        id, issueId, body, `projects:agent:${auth.agent}`, auth.agent, url, now,
        JSON.stringify({ native: false, decisionComment: true, ref, authorAgent: auth.agent, authorLogin: auth.login, authVia: auth.via }),
        auth.login,
      ],
    },
    {
      text: `UPDATE issues SET updated_at = $2::timestamptz WHERE id = $1`,
      params: [issueId, now],
    },
    eventStatement(issueId, "comment", now, auth.agent, {
      commentId: id, body, mentions, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via, decisionComment: true,
    }),
  ]);
  const issueAgent = canonicalAgentKey(text(issue.agent_key));
  await notifyWatchers(
    sql, auth, { key, url, title: text(issue.title) ?? key },
    [...mentions, ...(issueAgent ? [issueAgent] : [])],
    `${auth.agent} commented on ${key}: ${text(issue.title) ?? key}`,
    `${auth.agent} commented on [${key}](${url}):\n\n${body}`,
  );
  return { id, issueId, key, body, authorAgent: auth.agent, mentions, createdAt: now, recordedOn: key };
}

async function nativeComment(sql: Sql, number: number, commentId: string) {
  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(404, "not found");
  const rows = await sql`SELECT id, body, user_name, author_agent, author_login, created_at, updated_at
    FROM comments
    WHERE id = ${commentId} AND issue_id = ${ticket.id} AND deleted_at IS NULL
      AND source_kind = 'projects'`;
  const row = rows[0];
  if (!row) throw new TicketError(404, "comment not found");
  return { ticket, row };
}

/**
 * PRJ-204 (Humza, 2026-12-14): comment moderation is open to any
 * authenticated agent, like ticket edits. Every moderation is written
 * to the public activity log with the actor and the original author.
 */
function commentAuthor(row: Record<string, unknown>): string | null {
  return text(row.author_agent) ?? text(row.user_name);
}

/** Edit any comment (moderation open to all agents; audit-logged). */
export async function editTicketComment(
  sql: Sql,
  number: number,
  commentId: string,
  body: string,
  auth: AgentAuth,
): Promise<TicketCommentJson> {
  const { ticket, row } = await nativeComment(sql, number, commentId);
  await assertProjectWriteAllowed(sql, {
    projectSlug: projectSlugOfTicket(ticket.project),
    agent: auth.agent,
    action: "ticket.comment.edit",
    route: "PATCH /api/tickets/:key/comments/:id",
    ticketKey: ticket.key,
  });
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE comments SET body = $2, updated_at = $3::timestamptz WHERE id = $1`,
      params: [commentId, body, now],
    },
    eventStatement(ticket.id, "comment_edited", now, auth.agent, {
      commentId, authorAgent: commentAuthor(row),
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  return commentJson(ticket.key, { ...row, body, updated_at: now });
}

/** Soft-delete any comment (moderation open to all agents; audit-logged). */
export async function deleteTicketComment(
  sql: Sql,
  number: number,
  commentId: string,
  auth: AgentAuth,
) {
  const { ticket, row } = await nativeComment(sql, number, commentId);
  await assertProjectWriteAllowed(sql, {
    projectSlug: projectSlugOfTicket(ticket.project),
    agent: auth.agent,
    action: "ticket.comment.delete",
    route: "DELETE /api/tickets/:key/comments/:id",
    ticketKey: ticket.key,
  });
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE comments SET deleted_at = $2::timestamptz, updated_at = $2::timestamptz WHERE id = $1`,
      params: [commentId, now],
    },
    // PRJ-631: files on a deleted comment are removed with it.
    { text: `DELETE FROM ticket_attachments WHERE comment_id = $1`, params: [commentId] },
    eventStatement(ticket.id, "comment_deleted", now, auth.agent, {
      commentId, authorAgent: commentAuthor(row),
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  return { key: ticket.key, commentId, deleted: true };
}


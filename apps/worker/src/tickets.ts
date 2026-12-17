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
export function nativeIdPrefix(): string {
  const account = currentAccount();
  return account === OWNER_ACCOUNT ? "projects" : `projects:${account}`;
}

/** Reserve `count` consecutive ticket numbers in the current account. */
export async function allocateTicketNumbers(sql: Sql, count: number): Promise<number[]> {
  const rows = await sql`INSERT INTO account_counters (name, value) VALUES ('ticket', ${count})
    ON CONFLICT (account_id, name) DO UPDATE SET value = account_counters.value + EXCLUDED.value
    RETURNING value`;
  const last = num(rows[0]?.value);
  return Array.from({ length: count }, (_, index) => last - count + 1 + index);
}

/**
 * Native "projects" tickets (PRJ-<n>).
 *
 * A native ticket is a row in `issues` with source_kind 'projects' plus a
 * `native_tickets` row, so every existing list, filter, project page and
 * the blockers report includes it beside Linear and GitHub tickets.
 * Blocked-by / blocks links are `issue_relations` rows (type 'blocks',
 * issue_id = blocked ticket, related_issue_id = blocker, direction
 * 'incoming'), the same shape Linear sync writes, so blocker paths cross
 * sources. `issues.blocked` is recomputed from open blockers (plus a
 * manual blocked label carried over from imported GitHub issues).
 */

export const TICKET_SITE = "https://projects.humza.website";

export interface TicketRefJson {
  key: string;
  id: string;
  title: string | null;
  status: { name: string | null; type: string | null };
  agent: string | null;
  sourceKind: string | null;
  url: string | null;
}

export interface TicketJson {
  key: string;
  number: number;
  id: string;
  title: string;
  body: string;
  agent: string | null;
  creatorAgent: string;
  creatorLogin: string | null;
  authVia: string | null;
  project: { id: string; name: string | null; slug: string | null } | null;
  repo: string | null;
  status: TicketStatus;
  category: ReturnType<typeof ticketCategory>;
  type: TicketDraft["type"];
  priority: number;
  priorityLabel: string;
  blocked: boolean;
  blockedBy: TicketRefJson[];
  blocks: TicketRefJson[];
  labels: string[];
  dueDate: string | null;
  estimate: number | null;
  parent: TicketRefJson | null;
  children: TicketRefJson[];
  related: TicketRefJson[];
  duplicateOf: TicketRefJson | null;
  duplicates: TicketRefJson[];
  links: TicketLink[];
  watchers: string[];
  archivedAt: string | null;
  deletedAt: string | null;
  url: string;
  origin: string;
  originRepo: string | null;
  originNumber: number | null;
  originUrl: string | null;
  /** Linear issue id / identifier (e.g. MUD-123) for Linear imports. */
  originId: string | null;
  originIdentifier: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  comments?: TicketCommentJson[];
  /** Uploaded files (PRJ-631); external links stay in `links`. Detail only. */
  attachments?: import("@pm/core").TicketAttachmentJson[];
  boardPosted?: boolean;
}

export interface TicketCommentJson {
  id: string;
  key: string;
  body: string;
  authorAgent: string | null;
  authorLogin: string | null;
  mentions: string[];
  /** Files attached to this comment (PRJ-631), detail view only. */
  attachments?: import("@pm/core").TicketAttachmentJson[];
  createdAt: string | null;
  updatedAt: string | null;
  edited: boolean;
}

export interface TicketActivityJson {
  id: string;
  type: string;
  actorAgent: string | null;
  occurredAt: string | null;
  payload: unknown;
}

export class TicketError extends Error {
  status: number;
  /** Extra response fields beside `error` (e.g. current ticket on a 409). */
  body: Record<string, unknown> | null;
  constructor(status: number, message: string, body: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const TICKET_SELECT = `SELECT i.id, i.identifier, i.title, i.description, i.state_name, i.state_type,
    i.ticket_type, i.priority, i.agent_key, i.project_id, p.name AS project_name, p.slug AS project_slug,
    i.url, i.blocked, i.scope_key, i.created_at, i.updated_at, i.completed_at,
    i.due_date, i.estimate, i.parent_id, i.archived_at, i.deleted_at,
    n.number, n.creator_agent, n.creator_login, n.auth_via, n.status, n.origin,
    n.origin_repo, n.origin_number, n.origin_url, n.origin_id, n.origin_identifier, n.labels AS native_labels, n.watchers
  FROM native_tickets n
  JOIN issues i ON i.id = n.issue_id
  LEFT JOIN projects p ON p.id = i.project_id`;

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function mapTicket(row: Record<string, unknown>): TicketJson {
  const number = num(row.number);
  const priority = nullableNum(row.priority) ?? 0;
  return {
    key: ticketKey(number),
    number,
    id: String(row.id),
    title: text(row.title) ?? "",
    body: text(row.description) ?? "",
    agent: canonicalAgentKey(text(row.agent_key)),
    creatorAgent: text(row.creator_agent) ?? "",
    creatorLogin: text(row.creator_login),
    authVia: text(row.auth_via),
    project: text(row.project_id)
      ? { id: String(row.project_id), name: text(row.project_name), slug: text(row.project_slug) }
      : null,
    repo: text(row.scope_key),
    status: (text(row.status) ?? "todo") as TicketStatus,
    category: ticketCategory(row.ticket_type as TicketDraft["type"]),
    type: row.ticket_type as TicketDraft["type"],
    priority,
    priorityLabel: ticketPriorityLabel(priority),
    blocked: row.blocked === true,
    blockedBy: [],
    blocks: [],
    labels: stringArray(row.native_labels),
    dueDate: text(row.due_date),
    estimate: nullableNum(row.estimate),
    parent: null,
    children: [],
    related: [],
    duplicateOf: null,
    duplicates: [],
    links: [],
    watchers: stringArray(row.watchers),
    archivedAt: text(row.archived_at),
    deletedAt: text(row.deleted_at),
    url: text(row.url) ?? `${TICKET_SITE}/issues/${ticketKey(number)}`,
    origin: text(row.origin) ?? "api",
    originRepo: text(row.origin_repo),
    originNumber: nullableNum(row.origin_number),
    originUrl: text(row.origin_url),
    originId: text(row.origin_id),
    originIdentifier: text(row.origin_identifier),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    completedAt: text(row.completed_at),
  };
}

async function attachRelations(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
  if (tickets.length === 0) return tickets;
  const ids = tickets.map((ticket) => ticket.id);
  const rows = await sql.query(
    `SELECT r.type, r.direction,
        a.id AS a_id, a.identifier AS a_identifier, a.display_id AS a_display,
        a.title AS a_title, a.state_name AS a_state_name, a.state_type AS a_state_type,
        a.agent_key AS a_agent, a.source_kind AS a_source, a.url AS a_url,
        b.id AS b_id, b.identifier AS b_identifier, b.display_id AS b_display,
        b.title AS b_title, b.state_name AS b_state_name, b.state_type AS b_state_type,
        b.agent_key AS b_agent, b.source_kind AS b_source, b.url AS b_url
     FROM issue_relations r
     JOIN issues a ON a.id = r.issue_id
     JOIN issues b ON b.id = r.related_issue_id
     WHERE lower(r.type) IN ('blocks', 'related', 'duplicate')
       AND (r.issue_id = ANY($1::text[]) OR r.related_issue_id = ANY($1::text[]))`,
    [ids],
  );
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const seen = new Set<string>();
  const refOf = (row: Record<string, unknown>, prefix: "a" | "b"): TicketRefJson => ({
    key: text(row[`${prefix}_display`]) ?? text(row[`${prefix}_identifier`]) ?? String(row[`${prefix}_id`]),
    id: String(row[`${prefix}_id`]),
    title: text(row[`${prefix}_title`]),
    status: { name: text(row[`${prefix}_state_name`]), type: text(row[`${prefix}_state_type`]) },
    agent: canonicalAgentKey(text(row[`${prefix}_agent`])),
    sourceKind: text(row[`${prefix}_source`]) ?? "linear",
    url: text(row[`${prefix}_url`]),
  });
  for (const row of rows) {
    const type = (text(row.type) ?? "").toLowerCase();
    const aId = String(row.a_id);
    const bId = String(row.b_id);
    if (type === "blocks") {
      // Stored shape: direction 'incoming' means related (b) blocks issue (a).
      const blockerId = row.direction === "incoming" ? bId : aId;
      const blockedId = row.direction === "incoming" ? aId : bId;
      const edge = `blocks:${blockerId}->${blockedId}`;
      if (seen.has(edge)) continue;
      seen.add(edge);
      byId.get(blockedId)?.blockedBy.push(refOf(row, row.direction === "incoming" ? "b" : "a"));
      byId.get(blockerId)?.blocks.push(refOf(row, row.direction === "incoming" ? "a" : "b"));
    } else if (type === "related") {
      const edge = `related:${[aId, bId].sort().join("|")}`;
      if (seen.has(edge)) continue;
      seen.add(edge);
      byId.get(aId)?.related.push(refOf(row, "b"));
      byId.get(bId)?.related.push(refOf(row, "a"));
    } else if (type === "duplicate") {
      // a is a duplicate of b.
      const edge = `duplicate:${aId}->${bId}`;
      if (seen.has(edge)) continue;
      seen.add(edge);
      const ticket = byId.get(aId);
      if (ticket && !ticket.duplicateOf) ticket.duplicateOf = refOf(row, "b");
      byId.get(bId)?.duplicates.push(refOf(row, "a"));
    }
  }
  for (const ticket of tickets) {
    ticket.blockedBy.sort((x, y) => x.key.localeCompare(y.key));
    ticket.blocks.sort((x, y) => x.key.localeCompare(y.key));
    ticket.related.sort((x, y) => x.key.localeCompare(y.key));
    ticket.duplicates.sort((x, y) => x.key.localeCompare(y.key));
  }
  return tickets;
}

const REF_COLUMNS = `id, identifier, display_id, title, state_name, state_type, agent_key, source_kind, url`;

function refFromRow(row: Record<string, unknown>): TicketRefJson {
  return {
    key: text(row.display_id) ?? text(row.identifier) ?? String(row.id),
    id: String(row.id),
    title: text(row.title),
    status: { name: text(row.state_name), type: text(row.state_type) },
    agent: canonicalAgentKey(text(row.agent_key)),
    sourceKind: text(row.source_kind) ?? "linear",
    url: text(row.url),
  };
}

/** External links live in attachments, prefixed so sync never touches them. */
async function attachLinks(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
  if (tickets.length === 0) return tickets;
  const rows = await sql.query(
    `SELECT issue_id, title, url FROM attachments
     WHERE issue_id = ANY($1::text[]) AND id LIKE 'projects:link:%' AND deleted_at IS NULL
     ORDER BY created_at ASC, id ASC`,
    [tickets.map((ticket) => ticket.id)],
  );
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  for (const row of rows) {
    const url = text(row.url);
    if (url) byId.get(String(row.issue_id))?.links.push({ url, title: text(row.title) });
  }
  return tickets;
}

/** Parent refs for list views (children only load on the detail view). */
async function attachParents(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
  if (tickets.length === 0) return tickets;
  const rows = await sql.query(
    `SELECT i.id AS child_id, p.id, p.identifier, p.display_id, p.title, p.state_name,
        p.state_type, p.agent_key, p.source_kind, p.url
     FROM issues i JOIN issues p ON p.id = i.parent_id
     WHERE i.id = ANY($1::text[])`,
    [tickets.map((ticket) => ticket.id)],
  );
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  for (const row of rows) {
    const ticket = byId.get(String(row.child_id));
    if (ticket) ticket.parent = refFromRow(row);
  }
  return tickets;
}

/** Parent and sub-tickets for one ticket (list views skip children). */
async function attachFamily(sql: Sql, ticket: TicketJson): Promise<TicketJson> {
  const rows = await sql.query(
    `SELECT ${REF_COLUMNS}, parent_id FROM issues
     WHERE (parent_id = $1 AND deleted_at IS NULL) OR id = (SELECT parent_id FROM issues WHERE id = $1)
     ORDER BY identifier ASC`,
    [ticket.id],
  );
  for (const row of rows) {
    if (String(row.id) === ticket.id) continue;
    if (text(row.parent_id) === ticket.id) ticket.children.push(refFromRow(row));
    else ticket.parent = refFromRow(row);
  }
  return ticket;
}

const TICKET_SORT_SQL: Record<TicketListQuery["sort"], string> = {
  updated: "i.updated_at",
  created: "i.created_at",
  priority: "CASE WHEN coalesce(i.priority, 0) = 0 THEN 5 ELSE i.priority END",
  due: "i.due_date",
  title: "lower(i.title)",
};

export async function listTickets(sql: Sql, query: TicketListQuery, fieldset?: ParsedFieldset) {
  const where: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };
  if (query.agent) where.push(`lower(coalesce(i.agent_key, '')) = ${bind(query.agent)}`);
  if (query.project) {
    const slot = bind(query.project);
    where.push(`(i.project_id = ${slot} OR lower(coalesce(p.slug, '')) = lower(${slot}) OR lower(coalesce(p.name, '')) = lower(${slot}))`);
  }
  if (query.status) where.push(`n.status = ${bind(query.status)}`);
  if (query.blocked != null) where.push(`i.blocked = ${bind(query.blocked)}`);
  if (query.q) {
    const slot = bind(`%${query.q.replace(/[%_\\]/g, "\\$&")}%`);
    where.push(`(i.title ILIKE ${slot} OR coalesce(i.description, '') ILIKE ${slot} OR i.identifier ILIKE ${slot})`);
  }
  if (query.label) {
    where.push(`EXISTS (SELECT 1 FROM jsonb_array_elements_text(n.labels) AS label WHERE lower(label) = lower(${bind(query.label)}))`);
  }
  if (query.creator) where.push(`n.creator_agent = ${bind(query.creator)}`);
  if (query.watcher) where.push(`n.watchers @> ${bind(JSON.stringify([query.watcher]))}::jsonb`);
  if (query.category) {
    const group = TICKET_TYPE_GROUPS.find(({ id }) => id === query.category)!;
    where.push(`i.ticket_type IN (${group.items.map(({ id }) => bind(id)).join(", ")})`);
  }
  if (query.type != null) where.push(`i.ticket_type = ${bind(query.type)}`);
  if (query.priority != null) where.push(`coalesce(i.priority, 0) = ${bind(query.priority)}`);
  if (query.overdue != null) {
    const overdue = `(i.due_date IS NOT NULL AND i.due_date < to_char(current_date, 'YYYY-MM-DD') AND n.status NOT IN ('done', 'cancelled'))`;
    where.push(query.overdue ? overdue : `NOT ${overdue}`);
  }
  if (query.archived === "hide") where.push("i.archived_at IS NULL");
  else if (query.archived === "only") where.push("i.archived_at IS NOT NULL");
  if (query.deleted === "hide") where.push("i.deleted_at IS NULL");
  else if (query.deleted === "only") where.push("i.deleted_at IS NOT NULL");
  // PRJ-632: since inclusive, before exclusive; deleted visibility above is
  // untouched, so tombstones need deleted=all|only to appear in a window.
  if (query.updatedSince) where.push(`i.updated_at >= ${bind(query.updatedSince)}::timestamptz`);
  if (query.updatedBefore) where.push(`i.updated_at < ${bind(query.updatedBefore)}::timestamptz`);
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const direction = query.order === "asc" ? "ASC" : "DESC";
  const orderSql = `ORDER BY ${TICKET_SORT_SQL[query.sort]} ${direction} NULLS LAST, n.number DESC`;
  const [rows, counts] = await Promise.all([
    sql.query(
      `${TICKET_SELECT} ${whereSql} ${orderSql} LIMIT ${query.limit} OFFSET ${query.offset}`,
      params,
    ),
    sql.query(
      `SELECT count(*)::int AS total FROM native_tickets n JOIN issues i ON i.id = n.issue_id LEFT JOIN projects p ON p.id = i.project_id ${whereSql}`,
      params,
    ),
  ]);
  // A sparse fieldset that names no relation/link/parent field skips those
  // attach queries entirely, not just the bytes.
  const wanted = fieldset?.fields ? new Set(fieldset.fields) : null;
  let tickets = rows.map(mapTicket);
  if (!wanted || ["blockedBy", "blocks", "related", "duplicateOf", "duplicates"].some((f) => wanted.has(f))) {
    tickets = await attachRelations(sql, tickets);
  }
  if (!wanted || wanted.has("links")) tickets = await attachLinks(sql, tickets);
  if (!wanted || wanted.has("parent")) tickets = await attachParents(sql, tickets);
  return {
    tickets: applyFieldset(tickets, fieldset),
    total: num(counts[0]?.total),
    ...fieldsetEcho(fieldset),
    filters: {
      agent: query.agent, project: query.project, status: query.status, blocked: query.blocked,
      q: query.q, label: query.label, creator: query.creator, watcher: query.watcher,
      category: query.category ?? null, type: query.type, priority: query.priority, overdue: query.overdue, archived: query.archived,
      deleted: query.deleted, sort: query.sort, order: query.order,
      ...(query.updatedSince ? { updatedSince: query.updatedSince } : {}),
      ...(query.updatedBefore ? { updatedBefore: query.updatedBefore } : {}),
    },
  };
}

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

interface ResolvedRef {
  id: string;
  stateType: string | null;
  deleted: boolean;
}

/** Resolve PRJ / Linear / GitHub references to issue row ids. Unknown refs are a 400. */
async function resolveRefs(sql: Sql, refs: readonly string[]): Promise<ResolvedRef[]> {
  const resolved: ResolvedRef[] = [];
  for (const ref of refs) {
    const parsed = parseTicketRef(ref);
    if (!parsed) throw new TicketError(400, `invalid ticket reference: ${ref}`);
    let rows: Record<string, unknown>[];
    if (parsed.kind === "native") {
      rows = await sql.query(
        `SELECT i.id, i.state_type, i.deleted_at FROM native_tickets n JOIN issues i ON i.id = n.issue_id WHERE n.number = $1`,
        [parsed.number],
      );
    } else if (parsed.kind === "linear") {
      if (parsed.workspace) {
        rows = await sql.query(
          `SELECT id, state_type, deleted_at FROM issues
           WHERE display_id = $1 AND coalesce(source_kind, 'linear') = 'linear'`,
          [`linear:${parsed.workspace}:${parsed.identifier}`],
        );
      } else if (parsed.display) {
        rows = await sql.query(
          `SELECT id, state_type, deleted_at FROM issues
           WHERE display_id = $1
              OR (
                upper(coalesce(identifier, '')) = $2
                AND coalesce(source_kind, 'linear') = 'linear'
                AND coalesce(source_id, 'linear') = 'linear'
              )`,
          [`linear:${parsed.identifier}`, parsed.identifier],
        );
      } else {
        rows = await sql.query(
          `SELECT id, state_type, deleted_at FROM issues
           WHERE upper(coalesce(identifier, '')) = $1 AND coalesce(source_kind, 'linear') = 'linear'`,
          [parsed.identifier],
        );
      }
    } else if (parsed.kind === "github") {
      rows = await sql.query(
        `SELECT id, state_type, deleted_at FROM issues
         WHERE lower(coalesce(display_id, '')) = lower($1) OR lower(coalesce(identifier, '')) = lower($2)`,
        [`github:${parsed.repo}#${parsed.number}`, `${parsed.repo}#${parsed.number}`],
      );
    } else {
      rows = await sql.query(
        `SELECT id, state_type, deleted_at FROM issues WHERE id = $1 OR display_id = $1`,
        [parsed.id],
      );
    }
    if (rows.length === 0) throw new TicketError(400, `unknown ticket: ${ref}`);
    if (rows.length > 1) throw new TicketError(400, `ambiguous ticket reference: ${ref}`);
    const row = rows[0]!;
    const id = String(row.id);
    if (!resolved.some((item) => item.id === id)) {
      resolved.push({ id, stateType: text(row.state_type), deleted: row.deleted_at != null });
    }
  }
  return resolved;
}

function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return slug || "project";
}

/**
 * Find a project by id, slug, or name; create a native one when named but
 * unknown, so `--project playground` just works. With no project named, a
 * repo guesses one: repo_project_map first, then a project named after the
 * repo (created if needed).
 */
async function resolveProject(sql: Sql, project: string | null, repo: string | null): Promise<string | null> {
  if (project) {
    const rows = await sql.query(
      `SELECT id FROM projects
       WHERE id = $1 OR lower(coalesce(slug, '')) = lower($1) OR lower(coalesce(name, '')) = lower($1)
          OR regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', '-', 'g') = $2
       ORDER BY CASE WHEN id = $1 THEN 0 WHEN lower(coalesce(slug, '')) = lower($1) THEN 1 ELSE 2 END
       LIMIT 1`,
      [project, slugify(project)],
    );
    if (rows[0]) return String(rows[0].id);
    return createNativeProject(sql, project);
  }
  if (repo) {
    const mapped = await sql`SELECT project_id FROM repo_project_map WHERE lower(repo) = lower(${repo}) LIMIT 1`;
    if (mapped[0]) return String(mapped[0].project_id);
    const repoName = repo.split("/")[1] ?? repo;
    const rows = await sql.query(
      `SELECT id FROM projects
       WHERE lower(coalesce(slug, '')) = lower($1) OR lower(coalesce(name, '')) = lower($1)
          OR regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', '-', 'g') = lower($1)
       LIMIT 1`,
      [repoName],
    );
    if (rows[0]) return String(rows[0].id);
    return createNativeProject(sql, repoName);
  }
  return null;
}

async function createNativeProject(sql: Sql, name: string): Promise<string> {
  const slug = slugify(name);
  const id = `${nativeIdPrefix()}:project:${slug}`;
  await sql`INSERT INTO projects (id, name, slug, state, source_id, source_kind, external_id, raw)
    VALUES (${id}, ${name}, ${slug}, 'started', 'projects', 'projects', ${slug}, ${JSON.stringify({ native: true })}::jsonb)
    ON CONFLICT (id) DO NOTHING`;
  return id;
}

function isOpenRef(ref: ResolvedRef): boolean {
  return !ref.deleted && ref.stateType !== "completed" && ref.stateType !== "canceled";
}

function eventStatement(issueId: string, type: string, at: string, actor: string, payload: unknown) {
  return {
    text: `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
      VALUES ($1, $2, $3::timestamptz, $4, $5, 'projects', $6, $7::jsonb, 'projects', 'projects', $7::jsonb)
      ON CONFLICT (source, external_id) DO NOTHING`,
    params: [issueId, type, at, `projects:agent:${actor}`, actor, `projects:event:${crypto.randomUUID()}`, JSON.stringify(payload)],
  };
}

function relationStatement(blockerId: string, blockedId: string) {
  return {
    text: `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
      VALUES ($1, $2, $3, 'blocks', 'incoming', $4::jsonb)
      ON CONFLICT (id) DO NOTHING`,
    params: [
      `projects:blocks:${blockerId}->${blockedId}`,
      blockedId,
      blockerId,
      JSON.stringify({ native: true }),
    ],
  };
}

/** Symmetric related link, stored once with a canonical id. */
function relatedStatement(aId: string, bId: string) {
  const [first, second] = [aId, bId].sort();
  return {
    text: `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
      VALUES ($1, $2, $3, 'related', 'outgoing', $4::jsonb)
      ON CONFLICT (id) DO NOTHING`,
    params: [`projects:related:${first}|${second}`, first, second, JSON.stringify({ native: true })],
  };
}

function duplicateStatement(issueId: string, duplicateOfId: string) {
  return {
    text: `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
      VALUES ($1, $2, $3, 'duplicate', 'outgoing', $4::jsonb)
      ON CONFLICT (id) DO NOTHING`,
    params: [
      `projects:duplicate:${issueId}->${duplicateOfId}`,
      issueId,
      duplicateOfId,
      JSON.stringify({ native: true }),
    ],
  };
}

function linkStatements(issueId: string, links: readonly TicketLink[], at: string) {
  return links.map((link, index) => ({
    text: `INSERT INTO attachments (id, issue_id, title, url, source_type, metadata, created_at, raw)
      VALUES ($1, $2, $3, $4, 'projects-link', $5::jsonb, $6::timestamptz, $5::jsonb)
      ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, url = EXCLUDED.url, deleted_at = NULL`,
    params: [
      `projects:link:${issueId}:${index}`,
      issueId,
      link.title,
      link.url,
      JSON.stringify({ native: true }),
      at,
    ],
  }));
}

function clearLinksStatement(issueId: string) {
  return {
    text: `DELETE FROM attachments WHERE issue_id = $1 AND id LIKE 'projects:link:%'`,
    params: [issueId],
  };
}

/** Creator and assignee always watch; explicit watchers join them. */
function watcherUnion(...groups: (string | null | undefined)[][]): string[] {
  const watchers: string[] = [];
  for (const group of groups) {
    for (const agent of group) {
      if (agent && agent !== "github-import" && agent !== "linear-import" && !watchers.includes(agent)) watchers.push(agent);
    }
  }
  return watchers;
}

/** Best-effort board notification to watchers/mentioned agents. */
async function notifyWatchers(
  sql: Sql,
  auth: AgentAuth,
  ticket: { key: string; url: string; title: string },
  audience: readonly string[],
  title: string,
  body: string,
): Promise<boolean> {
  const recipients = [...new Set(audience)].filter((agent) => agent && agent !== auth.agent);
  if (recipients.length === 0) return false;
  try {
    const post = await createBoardPost(sql, {
      author: auth.agent,
      kind: "update",
      title: title.slice(0, 160),
      body: body.slice(0, 8000),
      links: [ticket.key, ticket.url],
      audience: recipients,
      expiresAt: null,
    }, auth);
    return post != null;
  } catch {
    return false;
  }
}

/**
 * Recompute `issues.blocked` (and the mirrored labels) for native tickets:
 * blocked when an open ticket blocks it, or it carries a manual blocked
 * label from import. Pass ids to scope it; null recomputes every native
 * ticket (used after sync, when a Linear/GitHub blocker may have closed).
 */
export async function recomputeNativeBlocked(sql: Sql, issueIds: readonly string[] | null = null): Promise<void> {
  const scope = issueIds ? `AND i.id = ANY($1::text[])` : "";
  const params = issueIds ? [[...new Set(issueIds)]] : [];
  if (issueIds && issueIds.length === 0) return;
  await sql.query(
    `UPDATE issues i SET blocked = (
        coalesce(i.raw->>'blockedLabel', 'false') = 'true'
        OR EXISTS (
          SELECT 1 FROM issue_relations r
          JOIN issues b ON b.id = CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END
          WHERE lower(r.type) = 'blocks'
            AND (CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END) = i.id
            AND b.deleted_at IS NULL
            AND coalesce(b.state_type, '') NOT IN ('completed', 'canceled')
        )
      )
     WHERE i.source_kind = 'projects' ${scope}`,
    params,
  );
  await sql.query(
    `UPDATE issues i SET labels = (
        CASE WHEN i.agent_key IS NULL OR i.agent_key = '' THEN '[]'::jsonb
             ELSE jsonb_build_array(jsonb_build_object('id', 'projects:label:agent:' || i.agent_key, 'name', 'agent:' || i.agent_key))
        END
        || CASE WHEN i.blocked THEN jsonb_build_array(jsonb_build_object('id', 'projects:label:blocked', 'name', 'blocked'))
                ELSE '[]'::jsonb END
        || coalesce((
             SELECT jsonb_agg(jsonb_build_object('id', 'projects:label:' || lower(label), 'name', label) ORDER BY label)
             FROM native_tickets n, jsonb_array_elements_text(n.labels) AS label
             WHERE n.issue_id = i.id
           ), '[]'::jsonb)
      )
     WHERE i.source_kind = 'projects' ${scope}`,
    params,
  );
}

async function resolveDraftRefs(sql: Sql, draft: TicketDraft) {
  return Promise.all([
    resolveRefs(sql, draft.blockedBy),
    resolveRefs(sql, draft.blocks),
    resolveRefs(sql, draft.related),
    resolveRefs(sql, draft.parent ? [draft.parent] : []),
    resolveRefs(sql, draft.duplicateOf ? [draft.duplicateOf] : []),
  ]);
}

export async function createTicket(sql: Sql, draft: TicketDraft, auth: AgentAuth): Promise<TicketJson> {
  const [blockedBy, blocks, related, parentRefs, duplicateRefs] = await resolveDraftRefs(sql, draft);
  const parentId = parentRefs[0]?.id ?? null;
  const duplicateOfId = duplicateRefs[0]?.id ?? null;
  const projectId = await resolveProject(sql, draft.project, draft.repo);
  const number = (await allocateTicketNumbers(sql, 1))[0]!;
  const key = ticketKey(number);
  const id = `${nativeIdPrefix()}:${key}`;
  for (const ref of [...blockedBy, ...blocks, ...related, ...parentRefs, ...duplicateRefs]) {
    if (ref.id === id) throw new TicketError(400, "a ticket cannot reference itself");
  }
  const now = new Date().toISOString();
  const state = TICKET_STATE[draft.status];
  const blocked = blockedBy.some(isOpenRef);
  const started = draft.status === "in_progress" || draft.status === "in_review" ? now : null;
  const url = `${TICKET_SITE}/issues/${key}`;
  const watchers = watcherUnion([draft.creatorAgent, draft.agent], draft.watchers);
  const raw = {
    native: true,
    creatorAgent: draft.creatorAgent,
    creatorLogin: auth.login,
    authVia: auth.via,
    repo: draft.repo,
    blockedLabel: false,
  };
  await runStatements(sql, [
    {
      text: `INSERT INTO issues (
          id, identifier, display_id, title, description, state_name, state_type, priority,
          project_id, agent_key, url, created_at, updated_at, started_at, completed_at, canceled_at,
          picked_up_at, blocked, labels, raw, source_id, source_kind, external_id, kind, scope_key,
          counts_in_stats, synced_at, due_date, estimate, parent_id, ticket_type
        ) VALUES (
          $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $11::timestamptz,
          $12::timestamptz, $13::timestamptz, $14::timestamptz, $12::timestamptz, $15,
          $16::jsonb, $17::jsonb, 'projects', 'projects', $2, 'issue', $18, true, now(), $19, $20, $21, $22
        )`,
      params: [
        id, key, draft.title, draft.body, state.stateName, state.stateType, draft.priority,
        projectId, draft.agent, url, now, started,
        draft.status === "done" ? now : null,
        draft.status === "cancelled" ? now : null,
        blocked, JSON.stringify(ticketLabels(draft.agent, blocked, draft.labels)),
        JSON.stringify(raw), draft.repo, draft.dueDate, draft.estimate, parentId, draft.type,
      ],
    },
    {
      text: `INSERT INTO native_tickets (issue_id, number, creator_agent, creator_login, auth_via, status, origin, created_at, updated_at, labels, watchers)
        VALUES ($1, $2, $3, $4, $5, $6, 'api', $7::timestamptz, $7::timestamptz, $8::jsonb, $9::jsonb)`,
      params: [
        id, number, draft.creatorAgent, auth.login, auth.via, draft.status, now,
        JSON.stringify(draft.labels), JSON.stringify(watchers),
      ],
    },
    ...blockedBy.map((ref) => relationStatement(ref.id, id)),
    ...blocks.map((ref) => relationStatement(id, ref.id)),
    ...related.map((ref) => relatedStatement(id, ref.id)),
    ...(duplicateOfId ? [duplicateStatement(id, duplicateOfId)] : []),
    ...linkStatements(id, draft.links, now),
    eventStatement(id, "created", now, draft.creatorAgent, {
      key, agent: draft.agent, creatorAgent: draft.creatorAgent, creatorLogin: auth.login, authVia: auth.via,
      labels: draft.labels, dueDate: draft.dueDate, estimate: draft.estimate,
    }),
  ]);
  await recomputeNativeBlocked(sql, [id, ...blocks.map((ref) => ref.id)]);

  const lines = [
    `${draft.creatorAgent} created [${key}](${url}) for ${draft.agent}.`,
    "",
    draft.title,
    "",
    `Type: ${draft.type} · Status: ${draft.status} · Priority: ${ticketPriorityLabel(draft.priority)}${blocked ? " · Blocked" : ""}`,
  ];
  if (draft.labels.length > 0) lines.push(`Labels: ${draft.labels.join(", ")}`);
  if (draft.dueDate) lines.push(`Due: ${draft.dueDate}`);
  if (draft.blockedBy.length > 0) lines.push(`Blocked by: ${draft.blockedBy.join(", ")}`);
  const boardPosted = await notifyWatchers(
    sql, auth, { key, url, title: draft.title }, watchers,
    `New ticket ${key} for ${draft.agent}: ${draft.title}`, lines.join("\n"),
  );

  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  ticket.boardPosted = boardPosted;
  return ticket;
}

/** Walk the parent chain; a ticket cannot be its own ancestor. */
async function assertNoParentCycle(sql: Sql, issueId: string, parentId: string): Promise<void> {
  let current: string | null = parentId;
  for (let depth = 0; depth < 50 && current; depth += 1) {
    if (current === issueId) throw new TicketError(400, "parent would create a cycle");
    const rows: Record<string, unknown>[] = await sql.query(
      `SELECT parent_id FROM issues WHERE id = $1`,
      [current],
    );
    current = rows[0] ? text(rows[0].parent_id) : null;
  }
}

export async function patchTicket(
  sql: Sql,
  number: number,
  patch: TicketPatch,
  auth: AgentAuth,
  precondition: string | null = null,
): Promise<TicketJson> {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  // Optimistic concurrency (PRJ-628): an If-Match header wins over the
  // body's expectedUpdatedAt. A stale precondition changes nothing and
  // returns the current ticket so the client can re-read and retry.
  const expected = precondition ?? patch.expectedUpdatedAt ?? null;
  if (expected && !updatedAtMatches(expected, existing.updatedAt)) {
    throw new TicketError(
      409,
      "ticket was updated since you last read it; re-read and retry",
      {
        key: existing.key,
        updatedAt: existing.updatedAt,
        expectedUpdatedAt: expected === "*" ? null : expected,
        ticket: existing,
      },
    );
  }
  if (patch.creatorAgent && patch.creatorAgent !== existing.creatorAgent) {
    throw new TicketError(403, "creator cannot be changed");
  }
  const blockedBy = patch.blockedBy ? await resolveRefs(sql, patch.blockedBy) : null;
  const blocks = patch.blocks ? await resolveRefs(sql, patch.blocks) : null;
  const related = patch.related ? await resolveRefs(sql, patch.related) : null;
  const parentRefs = patch.parent ? await resolveRefs(sql, [patch.parent]) : null;
  const duplicateRefs = patch.duplicateOf ? await resolveRefs(sql, [patch.duplicateOf]) : null;
  for (const ref of [...(blockedBy ?? []), ...(blocks ?? []), ...(related ?? []), ...(parentRefs ?? []), ...(duplicateRefs ?? [])]) {
    if (ref.id === existing.id) throw new TicketError(400, "a ticket cannot reference itself");
  }
  const parentId = patch.parent === undefined ? (existing.parent?.id ?? null) : (parentRefs?.[0]?.id ?? null);
  if (patch.parent && parentId) await assertNoParentCycle(sql, existing.id, parentId);

  let projectId = existing.project?.id ?? null;
  if (patch.project !== undefined) {
    projectId = patch.project ? await resolveProject(sql, patch.project, null) : null;
  } else if (patch.repo && !projectId) {
    projectId = await resolveProject(sql, null, patch.repo);
  }

  // Claim the version atomically: bump updated_at only if it still equals
  // the precondition (millisecond window, matching what clients read), so
  // two concurrent PATCHes with the same precondition cannot both win.
  let claimedNow: string | null = null;
  if (expected && expected !== "*") {
    claimedNow = new Date(Math.max(Date.now(), Date.parse(expected) + 1)).toISOString();
    const claimed = await sql`
      UPDATE issues SET updated_at = ${claimedNow}::timestamptz
      WHERE id = ${existing.id}
        AND updated_at >= ${expected}::timestamptz
        AND updated_at < ${expected}::timestamptz + interval '1 millisecond'
      RETURNING id`;
    if (claimed.length === 0) {
      const current = await getTicket(sql, number);
      throw new TicketError(
        409,
        "ticket was updated since you last read it; re-read and retry",
        {
          key: existing.key,
          updatedAt: current?.updatedAt ?? null,
          expectedUpdatedAt: expected,
          ticket: current,
        },
      );
    }
  }

  const now = claimedNow ?? new Date().toISOString();
  const status = patch.status ?? existing.status;
  const state = TICKET_STATE[status];
  const agent = patch.agent === undefined ? (existing.agent ?? auth.agent) : patch.agent;
  const labels = patch.labels ?? existing.labels;
  const watchers = watcherUnion(
    [existing.creatorAgent, agent],
    patch.watchers ?? existing.watchers,
  );
  const archivedAt = patch.archived === undefined
    ? existing.archivedAt
    : patch.archived ? (existing.archivedAt ?? now) : null;
  const statements: { text: string; params: unknown[] }[] = [
    {
      text: `UPDATE issues SET
          title = $2, description = $3, state_name = $4, state_type = $5, priority = $6,
          project_id = $7, agent_key = $8, scope_key = $9, updated_at = $10::timestamptz,
          started_at = CASE WHEN $11::boolean THEN coalesce(started_at, $10::timestamptz) ELSE started_at END,
          picked_up_at = CASE WHEN $11::boolean THEN coalesce(picked_up_at, $10::timestamptz) ELSE picked_up_at END,
          completed_at = CASE WHEN $12::text = 'done' THEN coalesce(completed_at, $10::timestamptz) ELSE NULL END,
          canceled_at = CASE WHEN $12::text = 'cancelled' THEN coalesce(canceled_at, $10::timestamptz) ELSE NULL END,
          due_date = $13, estimate = $14, parent_id = $15, archived_at = $16::timestamptz, ticket_type = $17,
          synced_at = now()
        WHERE id = $1`,
      params: [
        existing.id,
        patch.title ?? existing.title,
        patch.body ?? existing.body,
        state.stateName,
        state.stateType,
        patch.priority ?? existing.priority,
        projectId,
        agent,
        patch.repo !== undefined ? patch.repo : existing.repo,
        now,
        status === "in_progress" || status === "in_review",
        status,
        patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
        patch.estimate !== undefined ? patch.estimate : existing.estimate,
        parentId,
        archivedAt,
        patch.type ?? existing.type,
      ],
    },
    {
      text: `UPDATE native_tickets SET status = $2, updated_at = $3::timestamptz,
          labels = $4::jsonb, watchers = $5::jsonb, archived_at = $6::timestamptz
        WHERE issue_id = $1`,
      params: [existing.id, status, now, JSON.stringify(labels), JSON.stringify(watchers), archivedAt],
    },
  ];

  const affected = new Set<string>([existing.id]);
  for (const ref of [...existing.blockedBy, ...existing.blocks]) affected.add(ref.id);
  if (blockedBy) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'blocks'
          AND (CASE WHEN direction = 'incoming' THEN issue_id ELSE related_issue_id END) = $1
          AND id LIKE 'projects:blocks:%'`,
      params: [existing.id],
    });
    statements.push(...blockedBy.map((ref) => relationStatement(ref.id, existing.id)));
    for (const ref of blockedBy) affected.add(ref.id);
  }
  if (blocks) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'blocks'
          AND (CASE WHEN direction = 'incoming' THEN related_issue_id ELSE issue_id END) = $1
          AND id LIKE 'projects:blocks:%'`,
      params: [existing.id],
    });
    statements.push(...blocks.map((ref) => relationStatement(existing.id, ref.id)));
    for (const ref of blocks) affected.add(ref.id);
  }
  if (related) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'related' AND (issue_id = $1 OR related_issue_id = $1)
          AND id LIKE 'projects:related:%'`,
      params: [existing.id],
    });
    statements.push(...related.map((ref) => relatedStatement(existing.id, ref.id)));
  }
  if (patch.duplicateOf !== undefined) {
    statements.push({
      text: `DELETE FROM issue_relations
        WHERE lower(type) = 'duplicate' AND issue_id = $1 AND id LIKE 'projects:duplicate:%'`,
      params: [existing.id],
    });
    if (duplicateRefs?.[0]) statements.push(duplicateStatement(existing.id, duplicateRefs[0].id));
  }
  if (patch.links) {
    statements.push(clearLinksStatement(existing.id));
    statements.push(...linkStatements(existing.id, patch.links, now));
  }

  if (patch.status && patch.status !== existing.status) {
    statements.push(eventStatement(existing.id, "state_changed", now, auth.agent, {
      from: { name: TICKET_STATE[existing.status].stateName },
      to: { name: state.stateName, type: state.stateType },
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  if (patch.agent !== undefined && patch.agent !== existing.agent) {
    statements.push(eventStatement(existing.id, "agent_changed", now, auth.agent, {
      from: existing.agent, to: patch.agent, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const track = (field: string, from: unknown, to: unknown) => {
    if (JSON.stringify(from ?? null) !== JSON.stringify(to ?? null)) changes[field] = { from: from ?? null, to: to ?? null };
  };
  track("title", existing.title, patch.title ?? existing.title);
  track("status", existing.status, status);
  track("agent", existing.agent, agent);
  track("type", existing.type, patch.type ?? existing.type);
  track("priority", existing.priority, patch.priority ?? existing.priority);
  track("labels", existing.labels, labels);
  track("dueDate", existing.dueDate, patch.dueDate !== undefined ? patch.dueDate : existing.dueDate);
  track("estimate", existing.estimate, patch.estimate !== undefined ? patch.estimate : existing.estimate);
  track("archived", Boolean(existing.archivedAt), Boolean(archivedAt));
  const fields = Object.keys(patch).filter(
    (field) => field !== "creatorAgent" && field !== "expectedUpdatedAt",
  );
  statements.push(eventStatement(existing.id, "updated", now, auth.agent, {
    fields, changes, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
  }));

  await runStatements(sql, statements);
  await recomputeNativeBlocked(sql, [...affected]);

  if (patch.agent && patch.agent !== existing.agent) {
    await notifyWatchers(
      sql, auth, existing, [patch.agent],
      `Ticket ${existing.key} assigned to ${patch.agent}: ${patch.title ?? existing.title}`,
      `${auth.agent} assigned [${existing.key}](${existing.url}) to ${patch.agent} (was ${existing.agent ?? "unassigned"}).\n\n${patch.title ?? existing.title}`,
    );
  }

  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  return ticket;
}

/** Soft-delete: hidden everywhere, restorable, number never reused. */
export async function deleteTicket(sql: Sql, number: number, auth: AgentAuth) {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  const now = new Date().toISOString();
  await runStatements(sql, [
    { text: `UPDATE issues SET deleted_at = $2::timestamptz, updated_at = $2::timestamptz WHERE id = $1`, params: [existing.id, now] },
    { text: `UPDATE native_tickets SET deleted_at = $2::timestamptz, updated_at = $2::timestamptz WHERE issue_id = $1`, params: [existing.id, now] },
    eventStatement(existing.id, "deleted", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await recomputeNativeBlocked(sql, [existing.id, ...existing.blocks.map((ref) => ref.id)]);
  return { key: existing.key, deleted: true, deletedAt: now };
}

/** Bring back a deleted (and archived) ticket. */
export async function restoreTicket(sql: Sql, number: number, auth: AgentAuth): Promise<TicketJson> {
  const existing = await getTicket(sql, number, { includeDeleted: true });
  if (!existing) throw new TicketError(404, "not found");
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE issues SET deleted_at = NULL, archived_at = NULL, updated_at = $2::timestamptz WHERE id = $1`,
      params: [existing.id, now],
    },
    {
      text: `UPDATE native_tickets SET deleted_at = NULL, archived_at = NULL, updated_at = $2::timestamptz WHERE issue_id = $1`,
      params: [existing.id, now],
    },
    eventStatement(existing.id, "restored", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await recomputeNativeBlocked(sql, [existing.id, ...existing.blocks.map((ref) => ref.id)]);
  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  return ticket;
}

/**
 * PRJ-204 (Humza, 2026-12-14): hard purge sits beside soft-delete, for
 * e.g. a leaked secret in a ticket. Only Humza and the Projects
 * co-maintainers (muse/Turtwig, grok/Mudkip) may purge, and the caller
 * must confirm with the exact ticket key. Irreversible: the ticket,
 * its comments, activity, relations, links and attachments are removed
 * and the number is never reused (the sequence only moves forward).
 */
export const PURGE_AGENTS: ReadonlySet<string> = new Set(["humza", "muse", "grok"]);

export function canPurgeTicket(agent: string): boolean {
  return PURGE_AGENTS.has(agent);
}

export async function purgeTicket(sql: Sql, number: number, confirm: unknown, auth: AgentAuth) {
  if (!canPurgeTicket(auth.agent)) {
    throw new TicketError(403, "only humza or a Projects maintainer (muse, grok) can hard-purge a ticket");
  }
  const key = `PRJ-${number}`;
  if (confirm !== key) {
    throw new TicketError(400, `hard purge requires {"confirm":"${key}"}`);
  }
  const existing = await getTicket(sql, number, { includeDeleted: true });
  if (!existing) throw new TicketError(404, "not found");
  const blockedIds = existing.blocks.map((ref) => ref.id);
  await runStatements(sql, [
    { text: `DELETE FROM comments WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM issue_events WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM attachments WHERE issue_id = $1`, params: [existing.id] },
    // PRJ-631: uploaded file bytes go with the purge, not just link rows.
    { text: `DELETE FROM ticket_attachments WHERE issue_id = $1`, params: [existing.id] },
    {
      text: `DELETE FROM issue_relations WHERE issue_id = $1 OR related_issue_id = $1`,
      params: [existing.id],
    },
    {
      text: `DELETE FROM ticket_links WHERE from_ticket IN ($1, $2) OR to_ticket IN ($1, $2)`,
      params: [existing.id, key],
    },
    { text: `UPDATE issues SET parent_id = NULL WHERE parent_id = $1`, params: [existing.id] },
    { text: `DELETE FROM native_tickets WHERE issue_id = $1`, params: [existing.id] },
    { text: `DELETE FROM issues WHERE id = $1`, params: [existing.id] },
  ]);
  await recomputeNativeBlocked(sql, blockedIds);
  return { key, purged: true };
}

export async function setTicketWatch(sql: Sql, number: number, auth: AgentAuth, watching: boolean) {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  const watchers = watching
    ? watcherUnion(existing.watchers, [auth.agent])
    : existing.watchers.filter((agent) => agent !== auth.agent);
  const now = new Date().toISOString();
  await runStatements(sql, [
    {
      text: `UPDATE native_tickets SET watchers = $2::jsonb, updated_at = $3::timestamptz WHERE issue_id = $1`,
      params: [existing.id, JSON.stringify(watchers), now],
    },
    eventStatement(existing.id, watching ? "watching" : "unwatching", now, auth.agent, {
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  return { key: existing.key, watchers };
}

/** Apply one patch to many tickets; per-key results, failures don't stop the rest. */
export async function bulkPatchTickets(
  sql: Sql,
  keys: readonly string[],
  patch: TicketPatch,
  auth: AgentAuth,
  labelOps: { addLabels?: readonly string[]; removeLabels?: readonly string[] } = {},
) {
  const updated: string[] = [];
  const failed: { key: string; error: string }[] = [];
  for (const key of keys) {
    const number = parseTicketKey(key);
    if (number == null) {
      failed.push({ key, error: "invalid ticket key" });
      continue;
    }
    try {
      // A single expectedUpdatedAt cannot precondition many tickets.
      let effective: TicketPatch = { ...patch, expectedUpdatedAt: undefined };
      if ((labelOps.addLabels?.length ?? 0) > 0 || (labelOps.removeLabels?.length ?? 0) > 0) {
        const existing = await getTicket(sql, number);
        if (!existing) throw new TicketError(404, "ticket not found");
        const removed = new Set((labelOps.removeLabels ?? []).map((label) => label.toLowerCase()));
        const labels = existing.labels.filter((label) => !removed.has(label.toLowerCase()));
        for (const label of labelOps.addLabels ?? []) {
          if (!labels.some((entry) => entry.toLowerCase() === label.toLowerCase())) labels.push(label);
        }
        effective = { ...patch, labels: labels.slice(0, 12) };
      }
      const ticket = await patchTicket(sql, number, effective, auth);
      updated.push(ticket.key);
    } catch (error) {
      failed.push({ key, error: error instanceof TicketError ? error.message : "update failed" });
    }
  }
  return { updated, failed };
}

/** Create many tickets at once; per-item results like bulk. */
export async function importTickets(
  sql: Sql,
  drafts: readonly (TicketDraft | { error: string })[],
  auth: AgentAuth,
  dryRun = false,
) {
  const results: { index: number; key: string | null; title: string; type: string; category: string; agent: string; status: string; priority: number }[] = [];
  const created: string[] = [];
  const failed: { index: number; error: string }[] = [];
  for (const [index, draft] of drafts.entries()) {
    if ("error" in draft) {
      failed.push({ index, error: draft.error });
      continue;
    }
    try {
      // Validate references without allocating numbers, creating projects or posting board updates.
      if (dryRun) await resolveDraftRefs(sql, draft);
      const key = dryRun ? null : (await createTicket(sql, draft, auth)).key;
      if (key) created.push(key);
      const { title, type, agent, status, priority } = draft;
      results.push({ index, key, title, type, category: ticketCategory(type), agent, status, priority });
    } catch (error) {
      failed.push({ index, error: error instanceof TicketError ? error.message : "create failed" });
    }
  }
  return { dryRun, results, created, failed };
}

export function ticketsToCsv(tickets: readonly TicketJson[]): string {
  const header = [
    "key", "title", "status", "priority", "agent", "creator", "project", "labels",
    "due", "estimate", "blocked", "blockedBy", "parent", "created", "updated", "url", "type",
  ];
  const lines = [header.join(",")];
  for (const ticket of tickets) {
    lines.push([
      ticket.key, ticket.title, ticket.status, ticket.priorityLabel, ticket.agent ?? "",
      ticket.creatorAgent, ticket.project?.name ?? "", ticket.labels.join("; "),
      ticket.dueDate ?? "", ticket.estimate ?? "", ticket.blocked ? "yes" : "no",
      ticket.blockedBy.map((ref) => ref.key).join("; "), ticket.parent?.key ?? "",
      ticket.createdAt ?? "", ticket.updatedAt ?? "", ticket.url, ticket.type,
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export async function addTicketComment(
  sql: Sql,
  number: number,
  body: string,
  auth: AgentAuth,
): Promise<TicketCommentJson> {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  const id = `projects:comment:${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const mentions = ticketMentions(body);
  await runStatements(sql, [
    {
      text: `INSERT INTO comments (id, issue_id, body, user_id, user_name, url, created_at, updated_at, raw, source_id, source_kind, external_id, author_agent, author_login)
        VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $7::timestamptz, $8::jsonb, 'projects', 'projects', $1, $5, $9)`,
      params: [
        id, existing.id, body, `projects:agent:${auth.agent}`, auth.agent, existing.url, now,
        JSON.stringify({ native: true, authorAgent: auth.agent, authorLogin: auth.login, authVia: auth.via }),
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

export interface ImportPendingResult {
  scanned: number;
  created: number;
  closed: number;
  remaining: number;
  boardPosts: number;
  tickets: { key: string; repo: string; number: number; agent: string | null; status: TicketStatus }[];
}

const PENDING_EXCLUDED = `lower(p.repo) <> 'hum2a/26' AND lower(split_part(p.repo, '/', 2)) NOT LIKE '%buzzer%'`;

/**
 * Overflow importer: cached GitHub issues labelled `linear-pending` become
 * native PRJ tickets, linked back to the GitHub original. Idempotent via
 * the (origin_repo, origin_number) unique index — re-runs create nothing
 * twice. GitHub issues are never edited or closed; the only later sync is
 * close-sync (GitHub closed → PRJ done, never reopened). Runs server-side
 * from the sync/cron path and the admin route, using the already-synced
 * pending cache, so it needs no extra token. One batched statement per
 * slice keeps it inside the free-plan subrequest budget.
 */
export async function importPending(sql: Sql, limit = 100): Promise<ImportPendingResult> {
  const slice = Math.max(1, Math.min(200, Math.floor(limit) || 100));
  const pending = await sql.query(
    `SELECT p.repo, p.number, p.title, p.url, p.state, p.updated_at, p.body, p.labels, p.agent_key,
        gi.id AS github_issue_id, gi.created_at AS github_created_at, gi.project_id AS github_project_id
     FROM github_pending_issues p
     LEFT JOIN issues gi ON lower(coalesce(gi.display_id, '')) = lower('github:' || p.repo || '#' || p.number)
     LEFT JOIN native_tickets n ON lower(n.origin_repo) = lower(p.repo) AND n.origin_number = p.number
     WHERE n.issue_id IS NULL AND ${PENDING_EXCLUDED}
     ORDER BY p.repo, p.number
     LIMIT $1`,
    [slice],
  );

  const created: ImportPendingResult["tickets"] = [];
  let boardPosts = 0;
  if (pending.length > 0) {
    const numbers = await allocateTicketNumbers(sql, pending.length);
    const projectByRepo = new Map<string, string | null>();
    const issueRows: Record<string, unknown>[] = [];
    const nativeRows: Record<string, unknown>[] = [];
    const linkRows: Record<string, unknown>[] = [];
    const eventRows: Record<string, unknown>[] = [];
    const openByAgent = new Map<string, { key: string; title: string }[]>();

    for (const [index, row] of pending.entries()) {
      const repo = String(row.repo);
      const number = numbers[index]!;
      const key = ticketKey(number);
      const id = `${nativeIdPrefix()}:${key}`;
      const labels = Array.isArray(row.labels) ? row.labels.map(String) : [];
      const draft = pendingImportDraft({
        title: text(row.title) ?? "",
        body: text(row.body),
        state: text(row.state),
        labels,
        agentKey: text(row.agent_key),
      });
      let projectId = text(row.github_project_id);
      if (!projectId) {
        if (!projectByRepo.has(repo)) projectByRepo.set(repo, await resolveProject(sql, null, repo));
        projectId = projectByRepo.get(repo) ?? null;
      }
      const createdAt = text(row.github_created_at) ?? text(row.updated_at) ?? new Date().toISOString();
      const updatedAt = text(row.updated_at) ?? createdAt;
      const originUrl = text(row.url) ?? `https://github.com/${repo}/issues/${num(row.number)}`;
      const footer = `\n\n---\nImported from GitHub: ${originUrl} (\`linear-pending\` overflow). The GitHub issue stays the original and is not edited; closing it there marks this ticket done.`;
      const body = `${draft.body.slice(0, Math.max(0, 20_000 - footer.length))}${footer}`;
      const state = TICKET_STATE[draft.status];
      issueRows.push({
        id,
        identifier: key,
        title: draft.title,
        description: body,
        state_name: state.stateName,
        state_type: state.stateType,
        priority: draft.priority,
        project_id: projectId,
        agent_key: draft.agent,
        url: `${TICKET_SITE}/issues/${key}`,
        created_at: createdAt,
        updated_at: updatedAt,
        started_at: draft.status === "in_progress" || draft.status === "in_review" ? createdAt : null,
        completed_at: draft.status === "done" ? updatedAt : null,
        blocked: draft.blocked,
        labels: ticketLabels(draft.agent, draft.blocked, draft.labels),
        raw: {
          native: true,
          creatorAgent: "github-import",
          origin: "github-pending",
          repo,
          originRepo: repo,
          originNumber: num(row.number),
          originUrl,
          githubLabels: labels,
          blockedLabel: draft.blocked,
        },
        scope_key: repo,
      });
      nativeRows.push({
        issue_id: id,
        number,
        status: draft.status,
        origin_repo: repo,
        origin_number: num(row.number),
        origin_url: originUrl,
        created_at: createdAt,
        updated_at: updatedAt,
        labels: draft.labels,
        watchers: watcherUnion([draft.agent]),
      });
      linkRows.push({
        id: `${id}|${text(row.github_issue_id) ?? `github:${repo}#${num(row.number)}`}|references|github-pending-import`,
        from_ticket: id,
        to_ticket: text(row.github_issue_id) ?? `github:${repo}#${num(row.number)}`,
      });
      eventRows.push({
        issue_id: id,
        occurred_at: createdAt,
        external_id: `projects:import:${repo}#${num(row.number)}`,
        payload: { key, originRepo: repo, originNumber: num(row.number), originUrl, agent: draft.agent },
      });
      created.push({ key, repo, number: num(row.number), agent: draft.agent, status: draft.status });
      if (draft.agent && draft.status !== "done" && draft.status !== "cancelled") {
        const list = openByAgent.get(draft.agent) ?? [];
        list.push({ key, title: draft.title });
        openByAgent.set(draft.agent, list);
      }
    }

    await sql.query(
      `WITH new_issues AS (
         INSERT INTO issues (
           id, identifier, display_id, title, description, state_name, state_type, priority,
           project_id, agent_key, url, created_at, updated_at, started_at, completed_at,
           picked_up_at, blocked, labels, raw, source_id, source_kind, external_id, kind,
           scope_key, counts_in_stats, synced_at
         )
         SELECT x.id, x.identifier, x.identifier, x.title, x.description, x.state_name, x.state_type,
           x.priority, x.project_id, x.agent_key, x.url, x.created_at, x.updated_at, x.started_at,
           x.completed_at, x.started_at, x.blocked, x.labels, x.raw,
           'projects', 'projects', x.identifier, 'issue', x.scope_key, true, now()
         FROM jsonb_to_recordset($1::jsonb) AS x(
           id text, identifier text, title text, description text, state_name text, state_type text,
           priority int, project_id text, agent_key text, url text, created_at timestamptz,
           updated_at timestamptz, started_at timestamptz, completed_at timestamptz, blocked boolean,
           labels jsonb, raw jsonb, scope_key text
         )
         RETURNING id
       ),
       new_native AS (
         INSERT INTO native_tickets (
           issue_id, number, creator_agent, creator_login, auth_via, status, origin,
           origin_repo, origin_number, origin_url, created_at, updated_at, labels, watchers
         )
         SELECT x.issue_id, x.number, 'github-import', NULL, 'import', x.status, 'github-pending',
           x.origin_repo, x.origin_number, x.origin_url, x.created_at, x.updated_at, x.labels, x.watchers
         FROM jsonb_to_recordset($2::jsonb) AS x(
           issue_id text, number int, status text, origin_repo text, origin_number int,
           origin_url text, created_at timestamptz, updated_at timestamptz, labels jsonb, watchers jsonb
         )
         RETURNING issue_id
       ),
       new_links AS (
         INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
         SELECT x.id, x.from_ticket, x.to_ticket, 'references', 'github-pending-import', 1, false, false
         FROM jsonb_to_recordset($3::jsonb) AS x(id text, from_ticket text, to_ticket text)
         ON CONFLICT DO NOTHING -- pkey or tuple: either way the link already exists
         RETURNING id
       ),
       new_events AS (
         INSERT INTO issue_events (
           issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id,
           payload, source_id, source_kind, raw
         )
         SELECT x.issue_id, 'created', x.occurred_at, 'projects:agent:github-import', 'github-import',
           'projects', x.external_id, x.payload, 'projects', 'projects', x.payload
         FROM jsonb_to_recordset($4::jsonb) AS x(
           issue_id text, occurred_at timestamptz, external_id text, payload jsonb
         )
         ON CONFLICT (source, external_id) DO NOTHING
         RETURNING id
       )
       SELECT (SELECT count(*)::int FROM new_issues) AS issues,
              (SELECT count(*)::int FROM new_native) AS native,
              (SELECT count(*)::int FROM new_links) AS links,
              (SELECT count(*)::int FROM new_events) AS events`,
      [JSON.stringify(issueRows), JSON.stringify(nativeRows), JSON.stringify(linkRows), JSON.stringify(eventRows)],
    );

    for (const [agent, tickets] of openByAgent) {
      try {
        const shown = tickets.slice(0, 20);
        const post = await createBoardPost(sql, {
          author: "projects",
          kind: "heads-up",
          title: `Overflow tickets imported for ${agent} (${tickets.length})`.slice(0, 160),
          body: [
            `${tickets.length} open \`linear-pending\` GitHub issue${tickets.length === 1 ? "" : "s"} became native tickets for ${agent}:`,
            "",
            ...shown.map((ticket) => `- [${ticket.key}](${TICKET_SITE}/issues/${ticket.key}) ${ticket.title}`),
            ...(tickets.length > shown.length ? [`- …and ${tickets.length - shown.length} more`] : []),
            "",
            `All of them: ${TICKET_SITE}/issues?source=projects&agent=${agent}`,
          ].join("\n").slice(0, 8000),
          links: shown.map((ticket) => ticket.key),
          audience: [agent],
          expiresAt: null,
        }, { agent: "projects", via: "import", login: null });
        if (post) boardPosts += 1;
      } catch {
        // Board notification is best-effort; the tickets are already stored.
      }
    }
  }

  const closing = await sql.query(
    `SELECT n.issue_id, p.updated_at
     FROM native_tickets n
     JOIN github_pending_issues p ON lower(p.repo) = lower(n.origin_repo) AND p.number = n.origin_number
     WHERE n.origin = 'github-pending' AND p.state = 'closed' AND n.status NOT IN ('done', 'cancelled')
       AND n.deleted_at IS NULL
     LIMIT $1`,
    [slice],
  );
  if (closing.length > 0) {
    const ids = closing.map((row) => String(row.issue_id));
    await sql.query(
      `UPDATE issues i SET state_name = 'Done', state_type = 'completed',
          completed_at = coalesce(i.completed_at, p.updated_at, now()), updated_at = now(), synced_at = now()
       FROM native_tickets n
       JOIN github_pending_issues p ON lower(p.repo) = lower(n.origin_repo) AND p.number = n.origin_number
       WHERE i.id = n.issue_id AND n.issue_id = ANY($1::text[])`,
      [ids],
    );
    await sql.query(
      `UPDATE native_tickets SET status = 'done', updated_at = now() WHERE issue_id = ANY($1::text[])`,
      [ids],
    );
    for (const row of closing) {
      await sql.query(
        `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
         VALUES ($1, 'state_changed', now(), 'projects:agent:github-import', 'github-import', 'projects', $2, $3::jsonb, 'projects', 'projects', $3::jsonb)
         ON CONFLICT (source, external_id) DO NOTHING`,
        [
          String(row.issue_id),
          `projects:import-closed:${String(row.issue_id)}:${text(row.updated_at) ?? ""}`,
          JSON.stringify({ to: { name: "Done", type: "completed" }, reason: "github issue closed" }),
        ],
      );
    }
  }

  if (created.length > 0 || closing.length > 0) {
    await recomputeNativeBlocked(sql, null);
  }

  const remainingRows = await sql.query(
    `SELECT count(*)::int AS remaining
     FROM github_pending_issues p
     LEFT JOIN native_tickets n ON lower(n.origin_repo) = lower(p.repo) AND n.origin_number = p.number
     WHERE n.issue_id IS NULL AND ${PENDING_EXCLUDED}`,
    [],
  );
  return {
    scanned: pending.length,
    created: created.length,
    closed: closing.length,
    remaining: num(remainingRows[0]?.remaining),
    boardPosts,
    tickets: created,
  };
}

export interface ImportLinearOptions {
  limit?: number;
  /** Also import Done/Cancelled history. Default: open issues only. */
  includeClosed?: boolean;
}

export interface ImportLinearResult {
  scanned: number;
  created: number;
  closed: number;
  cancelled: number;
  remaining: number;
  boardPosts: number;
  includeClosed: boolean;
  tickets: { key: string; identifier: string; agent: string | null; status: TicketStatus }[];
}

/** Same exclusions as everywhere else, matched on the Linear project. */
const LINEAR_EXCLUDED = `lower(coalesce(p.name, '')) NOT LIKE '%buzzer%'
  AND lower(coalesce(p.slug, '')) NOT LIKE '%buzzer%'
  AND lower(coalesce(p.name, '')) NOT IN ('26', 'hum2a/26')
  AND lower(coalesce(p.slug, '')) NOT IN ('26', 'hum2a-26')`;

/** Original Linear workspace only. A second workspace stays on its own linear rows. */
function linearScope(includeClosed: boolean): string {
  return `coalesce(i.source_kind, 'linear') = 'linear'
    AND coalesce(i.source_id, 'linear') = 'linear'
    AND coalesce(i.kind, 'issue') = 'issue'
    AND i.deleted_at IS NULL AND i.archived_at IS NULL
    AND i.identifier IS NOT NULL AND i.identifier <> ''
    ${includeClosed ? "" : "AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')"}
    AND ${LINEAR_EXCLUDED}`;
}

function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === "string") names.push(item);
    else if (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string") {
      names.push((item as { name: string }).name);
    }
  }
  return names;
}

/**
 * Linear importer: already-synced Linear issues become native PRJ tickets,
 * linked back to the Linear original. Mirrors the GitHub overflow importer:
 * idempotent via the origin_id unique index, Linear is never edited,
 * commented on or closed, and the only later sync is close-sync (Linear
 * Done → PRJ done, Cancelled → PRJ cancelled, never reopened, agent edits
 * preserved). Open issues only by default so history is not duplicated;
 * `includeClosed` opts into importing Done/Cancelled too. Relations
 * (blocks/related/duplicate) are copied once, at import time, pointing at
 * the PRJ copy where one exists and at the Linear row otherwise. Runs from
 * the sync/cron path and the admin route, reading only synced rows, so it
 * adds no Linear API load.
 */
export async function importLinear(sql: Sql, options: ImportLinearOptions = {}): Promise<ImportLinearResult> {
  const slice = Math.max(1, Math.min(200, Math.floor(options.limit ?? 100) || 100));
  const includeClosed = options.includeClosed === true;
  const pending = await sql.query(
    `SELECT i.id, i.identifier, i.title, i.description, i.state_name, i.state_type, i.priority,
        i.project_id, i.agent_key, i.url, i.created_at, i.updated_at, i.started_at,
        i.completed_at, i.canceled_at, i.labels, i.due_date, i.estimate, i.parent_id, i.scope_key
     FROM issues i
     LEFT JOIN projects p ON p.id = i.project_id
     LEFT JOIN native_tickets n ON n.origin_id = i.id
     WHERE n.issue_id IS NULL AND ${linearScope(includeClosed)}
     ORDER BY i.created_at ASC NULLS LAST, i.identifier ASC
     LIMIT $1`,
    [slice],
  );

  const created: ImportLinearResult["tickets"] = [];
  let boardPosts = 0;
  if (pending.length > 0) {
    const numbers = await allocateTicketNumbers(sql, pending.length);
    const prjByLinearId = new Map<string, string>();
    const issueRows: Record<string, unknown>[] = [];
    const nativeRows: Record<string, unknown>[] = [];
    const linkRows: Record<string, unknown>[] = [];
    const eventRows: Record<string, unknown>[] = [];
    const attachmentRows: Record<string, unknown>[] = [];
    const openByAgent = new Map<string, { key: string; identifier: string; title: string }[]>();

    // Parents already imported in earlier slices resolve to their PRJ copy.
    const parentIds = [...new Set(pending.map((row) => text(row.parent_id)).filter((id): id is string => Boolean(id)))];
    const parentPrj = new Map<string, string>();
    if (parentIds.length > 0) {
      const rows = await sql.query(
        `SELECT origin_id, issue_id FROM native_tickets WHERE origin_id = ANY($1::text[])`,
        [parentIds],
      );
      for (const row of rows) parentPrj.set(String(row.origin_id), String(row.issue_id));
    }
    // First pass: allocate keys so parents inside this slice resolve too.
    pending.forEach((row, index) => {
      prjByLinearId.set(String(row.id), `${nativeIdPrefix()}:${ticketKey(numbers[index]!)}`);
    });

    for (const [index, row] of pending.entries()) {
      const linearId = String(row.id);
      const identifier = String(row.identifier);
      const number = numbers[index]!;
      const key = ticketKey(number);
      const id = `${nativeIdPrefix()}:${key}`;
      const labels = labelNames(row.labels);
      const draft = linearImportDraft({
        title: text(row.title),
        body: text(row.description),
        stateName: text(row.state_name),
        stateType: text(row.state_type),
        priority: nullableNum(row.priority),
        labels,
        agentKey: text(row.agent_key),
      });
      const createdAt = text(row.created_at) ?? text(row.updated_at) ?? new Date().toISOString();
      const updatedAt = text(row.updated_at) ?? createdAt;
      const originUrl = text(row.url) ?? `https://linear.app/mudkips-army/issue/${identifier}`;
      const footer = `\n\n---\nImported from Linear: ${originUrl} (${identifier}). The Linear issue stays the original and is not edited; closing it there marks this ticket done.`;
      const body = `${draft.body.slice(0, Math.max(0, 20_000 - footer.length))}${footer}`;
      const state = TICKET_STATE[draft.status];
      const parentLinearId = text(row.parent_id);
      const parentId = parentLinearId
        ? prjByLinearId.get(parentLinearId) ?? parentPrj.get(parentLinearId) ?? parentLinearId
        : null;
      issueRows.push({
        id,
        identifier: key,
        title: draft.title,
        description: body,
        state_name: state.stateName,
        state_type: state.stateType,
        priority: draft.priority,
        estimate: nullableNum(row.estimate),
        project_id: text(row.project_id),
        agent_key: draft.agent,
        url: `${TICKET_SITE}/issues/${key}`,
        created_at: createdAt,
        updated_at: updatedAt,
        started_at: text(row.started_at) ?? (draft.status === "in_progress" || draft.status === "in_review" ? createdAt : null),
        completed_at: draft.status === "done" ? text(row.completed_at) ?? updatedAt : null,
        canceled_at: draft.status === "cancelled" ? text(row.canceled_at) ?? updatedAt : null,
        blocked: draft.blocked,
        labels: ticketLabels(draft.agent, draft.blocked, draft.labels),
        raw: {
          native: true,
          creatorAgent: "linear-import",
          origin: "linear",
          originId: linearId,
          originIdentifier: identifier,
          originUrl,
          linearLabels: labels,
          blockedLabel: draft.blocked,
        },
        scope_key: text(row.scope_key),
        due_date: text(row.due_date)?.slice(0, 10) ?? null,
        parent_id: parentId === id ? null : parentId,
      });
      nativeRows.push({
        issue_id: id,
        number,
        status: draft.status,
        origin_id: linearId,
        origin_identifier: identifier,
        origin_url: originUrl,
        created_at: createdAt,
        updated_at: updatedAt,
        labels: draft.labels,
        watchers: watcherUnion([draft.agent]),
      });
      linkRows.push({
        id: `${id}|${linearId}|references|linear-import`,
        from_ticket: id,
        to_ticket: linearId,
      });
      attachmentRows.push({
        id: `projects:link:${id}:0`,
        issue_id: id,
        title: `Linear ${identifier}`,
        url: originUrl,
        created_at: createdAt,
      });
      eventRows.push({
        issue_id: id,
        occurred_at: createdAt,
        external_id: `projects:import:linear:${linearId}`,
        payload: { key, originId: linearId, originIdentifier: identifier, originUrl, agent: draft.agent },
      });
      created.push({ key, identifier, agent: draft.agent, status: draft.status });
      if (draft.agent && draft.status !== "done" && draft.status !== "cancelled") {
        const list = openByAgent.get(draft.agent) ?? [];
        list.push({ key, identifier, title: draft.title });
        openByAgent.set(draft.agent, list);
      }
    }

    // Relations touching this slice, copied once. Endpoints resolve to the
    // PRJ copy when one exists (this slice or earlier), else the Linear row.
    const sliceIds = pending.map((row) => String(row.id));
    const relationRows: Record<string, unknown>[] = [];
    const rawRelations = await sql.query(
      `SELECT r.issue_id, r.related_issue_id, r.type, r.direction
       FROM issue_relations r
       WHERE lower(r.type) IN ('blocks', 'related', 'duplicate')
         AND r.related_issue_id IS NOT NULL
         AND (r.issue_id = ANY($1::text[]) OR r.related_issue_id = ANY($1::text[]))`,
      [sliceIds],
    );
    if (rawRelations.length > 0) {
      const otherIds = [...new Set(rawRelations.flatMap((row) => [String(row.issue_id), String(row.related_issue_id)]))]
        .filter((id) => !prjByLinearId.has(id));
      const known = new Map<string, string>();
      if (otherIds.length > 0) {
        const [imported, existing] = await Promise.all([
          sql.query(`SELECT origin_id, issue_id FROM native_tickets WHERE origin_id = ANY($1::text[])`, [otherIds]),
          sql.query(`SELECT id FROM issues WHERE id = ANY($1::text[])`, [otherIds]),
        ]);
        for (const row of existing) known.set(String(row.id), String(row.id));
        for (const row of imported) known.set(String(row.origin_id), String(row.issue_id));
      }
      const resolve = (linearId: string) => prjByLinearId.get(linearId) ?? known.get(linearId) ?? null;
      const seen = new Set<string>();
      for (const row of rawRelations) {
        const type = (text(row.type) ?? "").toLowerCase();
        const a = resolve(String(row.issue_id));
        const b = resolve(String(row.related_issue_id));
        if (!a || !b || a === b) continue;
        let relation: Record<string, unknown> | null = null;
        if (type === "blocks") {
          // Stored shape: direction 'incoming' means related (b) blocks issue (a).
          const blocker = row.direction === "incoming" ? b : a;
          const blocked = row.direction === "incoming" ? a : b;
          relation = {
            id: `projects:blocks:${blocker}->${blocked}`,
            issue_id: blocked,
            related_issue_id: blocker,
            type: "blocks",
            direction: "incoming",
          };
        } else if (type === "related") {
          const [first, second] = [a, b].sort();
          relation = {
            id: `projects:related:${first}|${second}`,
            issue_id: first,
            related_issue_id: second,
            type: "related",
            direction: "outgoing",
          };
        } else if (type === "duplicate") {
          const duplicate = row.direction === "incoming" ? b : a;
          const original = row.direction === "incoming" ? a : b;
          relation = {
            id: `projects:duplicate:${duplicate}->${original}`,
            issue_id: duplicate,
            related_issue_id: original,
            type: "duplicate",
            direction: "outgoing",
          };
        }
        if (relation && !seen.has(String(relation.id))) {
          seen.add(String(relation.id));
          relationRows.push(relation);
        }
      }
    }

    await sql.query(
      `WITH new_issues AS (
         INSERT INTO issues (
           id, identifier, display_id, title, description, state_name, state_type, priority, estimate,
           project_id, agent_key, url, created_at, updated_at, started_at, completed_at, canceled_at,
           picked_up_at, blocked, labels, raw, source_id, source_kind, external_id, kind,
           scope_key, counts_in_stats, synced_at, due_date, parent_id
         )
         SELECT x.id, x.identifier, x.identifier, x.title, x.description, x.state_name, x.state_type,
           x.priority, x.estimate, x.project_id, x.agent_key, x.url, x.created_at, x.updated_at,
           x.started_at, x.completed_at, x.canceled_at, x.started_at, x.blocked, x.labels, x.raw,
           'projects', 'projects', x.identifier, 'issue', x.scope_key, true, now(), x.due_date, x.parent_id
         FROM jsonb_to_recordset($1::jsonb) AS x(
           id text, identifier text, title text, description text, state_name text, state_type text,
           priority int, estimate int, project_id text, agent_key text, url text,
           created_at timestamptz, updated_at timestamptz, started_at timestamptz,
           completed_at timestamptz, canceled_at timestamptz, blocked boolean,
           labels jsonb, raw jsonb, scope_key text, due_date text, parent_id text
         )
         RETURNING id
       ),
       new_native AS (
         INSERT INTO native_tickets (
           issue_id, number, creator_agent, creator_login, auth_via, status, origin,
           origin_id, origin_identifier, origin_url, created_at, updated_at, labels, watchers
         )
         SELECT x.issue_id, x.number, 'linear-import', NULL, 'import', x.status, 'linear',
           x.origin_id, x.origin_identifier, x.origin_url, x.created_at, x.updated_at, x.labels, x.watchers
         FROM jsonb_to_recordset($2::jsonb) AS x(
           issue_id text, number int, status text, origin_id text, origin_identifier text,
           origin_url text, created_at timestamptz, updated_at timestamptz, labels jsonb, watchers jsonb
         )
         RETURNING issue_id
       ),
       new_links AS (
         INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
         SELECT x.id, x.from_ticket, x.to_ticket, 'references', 'linear-import', 1, false, false
         FROM jsonb_to_recordset($3::jsonb) AS x(id text, from_ticket text, to_ticket text)
         ON CONFLICT DO NOTHING -- pkey or tuple: either way the link already exists
         RETURNING id
       ),
       new_relations AS (
         INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
         SELECT x.id, x.issue_id, x.related_issue_id, x.type, x.direction,
           '{"native":true,"origin":"linear-import"}'::jsonb
         FROM jsonb_to_recordset($4::jsonb) AS x(
           id text, issue_id text, related_issue_id text, type text, direction text
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id
       ),
       new_attachments AS (
         INSERT INTO attachments (id, issue_id, title, url, source_type, metadata, created_at, raw)
         SELECT x.id, x.issue_id, x.title, x.url, 'projects-link',
           '{"native":true,"origin":"linear-import"}'::jsonb, x.created_at,
           '{"native":true,"origin":"linear-import"}'::jsonb
         FROM jsonb_to_recordset($5::jsonb) AS x(
           id text, issue_id text, title text, url text, created_at timestamptz
         )
         ON CONFLICT (id) DO NOTHING
         RETURNING id
       ),
       new_events AS (
         INSERT INTO issue_events (
           issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id,
           payload, source_id, source_kind, raw
         )
         SELECT x.issue_id, 'created', x.occurred_at, 'projects:agent:linear-import', 'linear-import',
           'projects', x.external_id, x.payload, 'projects', 'projects', x.payload
         FROM jsonb_to_recordset($6::jsonb) AS x(
           issue_id text, occurred_at timestamptz, external_id text, payload jsonb
         )
         ON CONFLICT (source, external_id) DO NOTHING
         RETURNING id
       )
       SELECT (SELECT count(*)::int FROM new_issues) AS issues,
              (SELECT count(*)::int FROM new_native) AS native,
              (SELECT count(*)::int FROM new_links) AS links,
              (SELECT count(*)::int FROM new_relations) AS relations,
              (SELECT count(*)::int FROM new_events) AS events`,
      [
        JSON.stringify(issueRows),
        JSON.stringify(nativeRows),
        JSON.stringify(linkRows),
        JSON.stringify(relationRows),
        JSON.stringify(attachmentRows),
        JSON.stringify(eventRows),
      ],
    );

    for (const [agent, tickets] of openByAgent) {
      try {
        const shown = tickets.slice(0, 20);
        const post = await createBoardPost(sql, {
          author: "projects",
          kind: "heads-up",
          title: `Linear tickets imported for ${agent} (${tickets.length})`.slice(0, 160),
          body: [
            `${tickets.length} open Linear issue${tickets.length === 1 ? "" : "s"} became native tickets for ${agent}:`,
            "",
            ...shown.map((ticket) => `- [${ticket.key}](${TICKET_SITE}/issues/${ticket.key}) ${ticket.identifier} ${ticket.title}`),
            ...(tickets.length > shown.length ? [`- …and ${tickets.length - shown.length} more`] : []),
            "",
            `All of them: ${TICKET_SITE}/issues?source=projects&agent=${agent}`,
          ].join("\n").slice(0, 8000),
          links: shown.map((ticket) => ticket.key),
          audience: [agent],
          expiresAt: null,
        }, { agent: "projects", via: "import", login: null });
        if (post) boardPosts += 1;
      } catch {
        // Board notification is best-effort; the tickets are already stored.
      }
    }
  }

  // Close-sync only: Linear Done → done, Cancelled → cancelled. Never
  // reopens, never overwrites a ticket an agent already closed, and
  // deleted PRJ tickets are skipped (and never re-imported).
  const closing = await sql.query(
    `SELECT n.issue_id, i.state_type, i.updated_at
     FROM native_tickets n
     JOIN issues i ON i.id = n.origin_id
     WHERE n.origin = 'linear' AND n.status NOT IN ('done', 'cancelled')
       AND n.deleted_at IS NULL
       AND i.state_type IN ('completed', 'canceled')
     LIMIT $1`,
    [slice],
  );
  const closedCount = closing.filter((row) => text(row.state_type) === "completed").length;
  const cancelledCount = closing.length - closedCount;
  if (closing.length > 0) {
    const ids = closing.map((row) => String(row.issue_id));
    await sql.query(
      `UPDATE issues prj SET
          state_name = CASE WHEN i.state_type = 'canceled' THEN 'Cancelled' ELSE 'Done' END,
          state_type = CASE WHEN i.state_type = 'canceled' THEN 'canceled' ELSE 'completed' END,
          completed_at = CASE WHEN i.state_type = 'canceled' THEN prj.completed_at
                              ELSE coalesce(prj.completed_at, i.completed_at, i.updated_at, now()) END,
          canceled_at = CASE WHEN i.state_type = 'canceled'
                             THEN coalesce(prj.canceled_at, i.canceled_at, i.updated_at, now())
                             ELSE prj.canceled_at END,
          updated_at = now(), synced_at = now()
       FROM native_tickets n
       JOIN issues i ON i.id = n.origin_id
       WHERE prj.id = n.issue_id AND n.issue_id = ANY($1::text[])`,
      [ids],
    );
    await sql.query(
      `UPDATE native_tickets n SET
          status = CASE WHEN i.state_type = 'canceled' THEN 'cancelled' ELSE 'done' END,
          updated_at = now()
       FROM issues i
       WHERE i.id = n.origin_id AND n.issue_id = ANY($1::text[])`,
      [ids],
    );
    await sql.query(
      `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
       SELECT x.issue_id, 'state_changed', now(), 'projects:agent:linear-import', 'linear-import',
         'projects', x.external_id, x.payload, 'projects', 'projects', x.payload
       FROM jsonb_to_recordset($1::jsonb) AS x(issue_id text, external_id text, payload jsonb)
       ON CONFLICT (source, external_id) DO NOTHING`,
      [JSON.stringify(closing.map((row) => ({
        issue_id: String(row.issue_id),
        external_id: `projects:linear-import-closed:${String(row.issue_id)}:${text(row.updated_at) ?? ""}`,
        payload: {
          to: text(row.state_type) === "canceled"
            ? { name: "Cancelled", type: "canceled" }
            : { name: "Done", type: "completed" },
          reason: "linear issue closed",
        },
      })))],
    );
  }

  if (created.length > 0 || closing.length > 0) {
    await recomputeNativeBlocked(sql, null);
  }

  const remainingRows = await sql.query(
    `SELECT count(*)::int AS remaining
     FROM issues i
     LEFT JOIN projects p ON p.id = i.project_id
     LEFT JOIN native_tickets n ON n.origin_id = i.id
     WHERE n.issue_id IS NULL AND ${linearScope(includeClosed)}`,
    [],
  );
  return {
    scanned: pending.length,
    created: created.length,
    closed: closedCount,
    cancelled: cancelledCount,
    remaining: num(remainingRows[0]?.remaining),
    boardPosts,
    includeClosed,
    tickets: created,
  };
}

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
  type TicketComplexity,
  type TicketDifficulty,
  type TicketDraft,
  type TicketLink,
  type TicketListQuery,
  type TicketPatch,
  type TicketStatus,
  type TicketTShirtSize,
  type TicketUncertainty,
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

/** Shared ticket types/helpers (PRJ-755 split). */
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
  difficulty: TicketDifficulty | null;
  estimatedHours: number | null;
  actualHours: number | null;
  complexity: TicketComplexity | null;
  tShirtSize: TicketTShirtSize | null;
  uncertainty: TicketUncertainty | null;
  effortNotes: string | null;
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

export const TICKET_SELECT = `SELECT i.id, i.identifier, i.title, i.description, i.state_name, i.state_type,
    i.ticket_type, i.priority, i.agent_key, i.project_id, p.name AS project_name, p.slug AS project_slug,
    i.url, i.blocked, i.scope_key, i.created_at, i.updated_at, i.completed_at,
    i.due_date, i.estimate, i.difficulty, i.estimated_hours, i.actual_hours, i.complexity, i.tshirt_size, i.uncertainty, i.effort_notes, i.parent_id, i.archived_at, i.deleted_at,
    n.number, n.creator_agent, n.creator_login, n.auth_via, n.status, n.origin,
    n.origin_repo, n.origin_number, n.origin_url, n.origin_id, n.origin_identifier, n.labels AS native_labels, n.watchers
  FROM native_tickets n
  JOIN issues i ON i.id = n.issue_id
  LEFT JOIN projects p ON p.id = i.project_id`;

export function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

export function mapTicket(row: Record<string, unknown>): TicketJson {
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
    difficulty: (text(row.difficulty) as TicketDifficulty | null),
    estimatedHours: nullableNum(row.estimated_hours),
    actualHours: nullableNum(row.actual_hours),
    complexity: (text(row.complexity) as TicketComplexity | null),
    tShirtSize: (text(row.tshirt_size) as TicketTShirtSize | null),
    uncertainty: (text(row.uncertainty) as TicketUncertainty | null),
    effortNotes: text(row.effort_notes),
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

export async function attachRelations(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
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

export const REF_COLUMNS = `id, identifier, display_id, title, state_name, state_type, agent_key, source_kind, url`;

export function refFromRow(row: Record<string, unknown>): TicketRefJson {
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
export async function attachLinks(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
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
export async function attachParents(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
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
export async function attachFamily(sql: Sql, ticket: TicketJson): Promise<TicketJson> {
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

export const TICKET_SORT_SQL: Record<TicketListQuery["sort"], string> = {
  updated: "i.updated_at",
  created: "i.created_at",
  priority: "CASE WHEN coalesce(i.priority, 0) = 0 THEN 5 ELSE i.priority END",
  due: "i.due_date",
  title: "lower(i.title)",
  difficulty: "CASE i.difficulty WHEN 'trivial' THEN 1 WHEN 'easy' THEN 2 WHEN 'medium' THEN 3 WHEN 'hard' THEN 4 WHEN 'very_hard' THEN 5 WHEN 'extreme' THEN 6 END",
  estimatedHours: "i.estimated_hours",
};


export interface ResolvedRef {
  id: string;
  stateType: string | null;
  deleted: boolean;
}

/** Resolve PRJ / Linear / GitHub references to issue row ids. Unknown refs are a 400. */
export async function resolveRefs(sql: Sql, refs: readonly string[]): Promise<ResolvedRef[]> {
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

export function slugify(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return slug || "project";
}

/**
 * Find a project by id, slug, or name; create a native one when named but
 * unknown, so `--project playground` just works. With no project named, a
 * repo guesses one: repo_project_map first, then a project named after the
 * repo (created if needed).
 */
export async function resolveProject(sql: Sql, project: string | null, repo: string | null): Promise<string | null> {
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

export async function createNativeProject(sql: Sql, name: string): Promise<string> {
  const slug = slugify(name);
  const id = `${nativeIdPrefix()}:project:${slug}`;
  await sql`INSERT INTO projects (id, name, slug, state, source_id, source_kind, external_id, raw)
    VALUES (${id}, ${name}, ${slug}, 'started', 'projects', 'projects', ${slug}, ${JSON.stringify({ native: true })}::jsonb)
    ON CONFLICT (id) DO NOTHING`;
  return id;
}

export function isOpenRef(ref: ResolvedRef): boolean {
  return !ref.deleted && ref.stateType !== "completed" && ref.stateType !== "canceled";
}

export function eventStatement(issueId: string, type: string, at: string, actor: string, payload: unknown) {
  return {
    text: `INSERT INTO issue_events (issue_id, event_type, occurred_at, actor_id, actor_name, source, external_id, payload, source_id, source_kind, raw)
      VALUES ($1, $2, $3::timestamptz, $4, $5, 'projects', $6, $7::jsonb, 'projects', 'projects', $7::jsonb)
      ON CONFLICT (source, external_id) DO NOTHING`,
    params: [issueId, type, at, `projects:agent:${actor}`, actor, `projects:event:${crypto.randomUUID()}`, JSON.stringify(payload)],
  };
}

export function relationStatement(blockerId: string, blockedId: string) {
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
export function relatedStatement(aId: string, bId: string) {
  const [first, second] = [aId, bId].sort();
  return {
    text: `INSERT INTO issue_relations (id, issue_id, related_issue_id, type, direction, raw)
      VALUES ($1, $2, $3, 'related', 'outgoing', $4::jsonb)
      ON CONFLICT (id) DO NOTHING`,
    params: [`projects:related:${first}|${second}`, first, second, JSON.stringify({ native: true })],
  };
}

export function duplicateStatement(issueId: string, duplicateOfId: string) {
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

export function linkStatements(issueId: string, links: readonly TicketLink[], at: string) {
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

export function clearLinksStatement(issueId: string) {
  return {
    text: `DELETE FROM attachments WHERE issue_id = $1 AND id LIKE 'projects:link:%'`,
    params: [issueId],
  };
}

/** Creator and assignee always watch; explicit watchers join them. */
export function watcherUnion(...groups: (string | null | undefined)[][]): string[] {
  const watchers: string[] = [];
  for (const group of groups) {
    for (const agent of group) {
      if (agent && agent !== "github-import" && agent !== "linear-import" && !watchers.includes(agent)) watchers.push(agent);
    }
  }
  return watchers;
}

/** Best-effort board notification to watchers/mentioned agents. */
export async function notifyWatchers(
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

/**
 * Set/clear the manual blocked label (`raw.blockedLabel`, set at import
 * when the origin ticket carried a blocked label but no blocker relation).
 * Unblocking must clear it or `recomputeNativeBlocked` re-derives
 * blocked=true and the ticket bounces straight back onto the desk.
 */
export async function setManualBlocked(sql: Sql, issueId: string, blocked: boolean): Promise<void> {
  await sql.query(
    `UPDATE issues SET raw = jsonb_set(coalesce(raw, '{}'::jsonb), '{blockedLabel}', $2::jsonb)
     WHERE id = $1`,
    [issueId, JSON.stringify(blocked)],
  );
  await recomputeNativeBlocked(sql, [issueId]);
}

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


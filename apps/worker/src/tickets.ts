import {
  TICKET_STATE,
  canonicalAgentKey,
  parseTicketRef,
  pendingImportDraft,
  ticketKey,
  ticketLabels,
  ticketPriorityLabel,
  type TicketDraft,
  type TicketListQuery,
  type TicketPatch,
  type TicketStatus,
} from "@pm/core";
import type { AgentAuth } from "./agent-auth.ts";
import { createBoardPost } from "./board.ts";
import { nullableNum, num, runStatements, text, type Sql } from "./db.ts";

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
  priority: number;
  priorityLabel: string;
  blocked: boolean;
  blockedBy: TicketRefJson[];
  blocks: TicketRefJson[];
  url: string;
  origin: string;
  originRepo: string | null;
  originNumber: number | null;
  originUrl: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  comments?: TicketCommentJson[];
  boardPosted?: boolean;
}

export interface TicketCommentJson {
  id: string;
  key: string;
  body: string;
  authorAgent: string | null;
  authorLogin: string | null;
  createdAt: string | null;
}

export class TicketError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TICKET_SELECT = `SELECT i.id, i.identifier, i.title, i.description, i.state_name, i.state_type,
    i.priority, i.agent_key, i.project_id, p.name AS project_name, p.slug AS project_slug,
    i.url, i.blocked, i.scope_key, i.created_at, i.updated_at, i.completed_at,
    n.number, n.creator_agent, n.creator_login, n.auth_via, n.status, n.origin,
    n.origin_repo, n.origin_number, n.origin_url
  FROM native_tickets n
  JOIN issues i ON i.id = n.issue_id
  LEFT JOIN projects p ON p.id = i.project_id`;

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
    priority,
    priorityLabel: ticketPriorityLabel(priority),
    blocked: row.blocked === true,
    blockedBy: [],
    blocks: [],
    url: text(row.url) ?? `${TICKET_SITE}/issues/${ticketKey(number)}`,
    origin: text(row.origin) ?? "api",
    originRepo: text(row.origin_repo),
    originNumber: nullableNum(row.origin_number),
    originUrl: text(row.origin_url),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    completedAt: text(row.completed_at),
  };
}

async function attachRelations(sql: Sql, tickets: TicketJson[]): Promise<TicketJson[]> {
  if (tickets.length === 0) return tickets;
  const ids = tickets.map((ticket) => ticket.id);
  const rows = await sql.query(
    `SELECT r.issue_id, r.related_issue_id, r.direction,
        b.id AS blocker_id, b.identifier AS blocker_identifier, b.display_id AS blocker_display,
        b.title AS blocker_title, b.state_name AS blocker_state_name, b.state_type AS blocker_state_type,
        b.agent_key AS blocker_agent, b.source_kind AS blocker_source, b.url AS blocker_url,
        d.id AS blocked_id, d.identifier AS blocked_identifier, d.display_id AS blocked_display,
        d.title AS blocked_title, d.state_name AS blocked_state_name, d.state_type AS blocked_state_type,
        d.agent_key AS blocked_agent, d.source_kind AS blocked_source, d.url AS blocked_url
     FROM issue_relations r
     JOIN issues b ON b.id = CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END
     JOIN issues d ON d.id = CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END
     WHERE lower(r.type) = 'blocks'
       AND (r.issue_id = ANY($1::text[]) OR r.related_issue_id = ANY($1::text[]))`,
    [ids],
  );
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  const seen = new Set<string>();
  for (const row of rows) {
    const blockerId = String(row.blocker_id);
    const blockedId = String(row.blocked_id);
    const edge = `${blockerId}->${blockedId}`;
    if (seen.has(edge)) continue;
    seen.add(edge);
    const ref = (prefix: "blocker" | "blocked"): TicketRefJson => ({
      key: text(row[`${prefix}_display`]) ?? text(row[`${prefix}_identifier`]) ?? String(row[`${prefix}_id`]),
      id: String(row[`${prefix}_id`]),
      title: text(row[`${prefix}_title`]),
      status: { name: text(row[`${prefix}_state_name`]), type: text(row[`${prefix}_state_type`]) },
      agent: canonicalAgentKey(text(row[`${prefix}_agent`])),
      sourceKind: text(row[`${prefix}_source`]) ?? "linear",
      url: text(row[`${prefix}_url`]),
    });
    byId.get(blockedId)?.blockedBy.push(ref("blocker"));
    byId.get(blockerId)?.blocks.push(ref("blocked"));
  }
  for (const ticket of tickets) {
    ticket.blockedBy.sort((a, b) => a.key.localeCompare(b.key));
    ticket.blocks.sort((a, b) => a.key.localeCompare(b.key));
  }
  return tickets;
}

export async function listTickets(sql: Sql, query: TicketListQuery) {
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
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const [rows, counts] = await Promise.all([
    sql.query(
      `${TICKET_SELECT} ${whereSql} ORDER BY i.updated_at DESC NULLS LAST, n.number DESC LIMIT ${query.limit} OFFSET ${query.offset}`,
      params,
    ),
    sql.query(
      `SELECT count(*)::int AS total FROM native_tickets n JOIN issues i ON i.id = n.issue_id LEFT JOIN projects p ON p.id = i.project_id ${whereSql}`,
      params,
    ),
  ]);
  const tickets = await attachRelations(sql, rows.map(mapTicket));
  return {
    tickets,
    total: num(counts[0]?.total),
    filters: { agent: query.agent, project: query.project, status: query.status, blocked: query.blocked },
  };
}

export async function getTicket(sql: Sql, number: number): Promise<TicketJson | null> {
  const rows = await sql.query(`${TICKET_SELECT} WHERE n.number = $1`, [number]);
  const row = rows[0];
  if (!row) return null;
  const [ticket] = await attachRelations(sql, [mapTicket(row)]);
  if (!ticket) return null;
  const comments = await sql`SELECT id, body, user_name, author_agent, author_login, created_at
    FROM comments WHERE issue_id = ${ticket.id} AND deleted_at IS NULL ORDER BY created_at ASC`;
  ticket.comments = comments.map((comment) => ({
    id: String(comment.id),
    key: ticket.key,
    body: text(comment.body) ?? "",
    authorAgent: text(comment.author_agent) ?? text(comment.user_name),
    authorLogin: text(comment.author_login),
    createdAt: text(comment.created_at),
  }));
  return ticket;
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
      rows = await sql.query(
        `SELECT id, state_type, deleted_at FROM issues
         WHERE upper(coalesce(identifier, '')) = $1 AND coalesce(source_kind, 'linear') = 'linear'`,
        [parsed.identifier],
      );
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
  const id = `projects:project:${slug}`;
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
      )
     WHERE i.source_kind = 'projects' ${scope}`,
    params,
  );
}

export async function createTicket(sql: Sql, draft: TicketDraft, auth: AgentAuth): Promise<TicketJson> {
  const [blockedBy, blocks] = await Promise.all([
    resolveRefs(sql, draft.blockedBy),
    resolveRefs(sql, draft.blocks),
  ]);
  const projectId = await resolveProject(sql, draft.project, draft.repo);
  const allocated = await sql`SELECT nextval('native_ticket_number_seq')::int AS number`;
  const number = num(allocated[0]?.number);
  const key = ticketKey(number);
  const id = `projects:${key}`;
  for (const ref of [...blockedBy, ...blocks]) {
    if (ref.id === id) throw new TicketError(400, "a ticket cannot block itself");
  }
  const now = new Date().toISOString();
  const state = TICKET_STATE[draft.status];
  const blocked = blockedBy.some(isOpenRef);
  const started = draft.status === "in_progress" || draft.status === "in_review" ? now : null;
  const url = `${TICKET_SITE}/issues/${key}`;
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
          counts_in_stats, synced_at
        ) VALUES (
          $1, $2, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $11::timestamptz,
          $12::timestamptz, $13::timestamptz, $14::timestamptz, $12::timestamptz, $15,
          $16::jsonb, $17::jsonb, 'projects', 'projects', $2, 'issue', $18, true, now()
        )`,
      params: [
        id, key, draft.title, draft.body, state.stateName, state.stateType, draft.priority,
        projectId, draft.agent, url, now, started,
        draft.status === "done" ? now : null,
        draft.status === "cancelled" ? now : null,
        blocked, JSON.stringify(ticketLabels(draft.agent, blocked)), JSON.stringify(raw), draft.repo,
      ],
    },
    {
      text: `INSERT INTO native_tickets (issue_id, number, creator_agent, creator_login, auth_via, status, origin, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, 'api', $7::timestamptz, $7::timestamptz)`,
      params: [id, number, draft.creatorAgent, auth.login, auth.via, draft.status, now],
    },
    ...blockedBy.map((ref) => relationStatement(ref.id, id)),
    ...blocks.map((ref) => relationStatement(id, ref.id)),
    eventStatement(id, "created", now, draft.creatorAgent, {
      key, agent: draft.agent, creatorAgent: draft.creatorAgent, creatorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  await recomputeNativeBlocked(sql, [id, ...blocks.map((ref) => ref.id)]);

  let boardPosted = false;
  try {
    const title = `New ticket ${key} for ${draft.agent}: ${draft.title}`.slice(0, 160);
    const lines = [
      `${draft.creatorAgent} created [${key}](${url}) for ${draft.agent}.`,
      "",
      draft.title,
      "",
      `Status: ${draft.status} · Priority: ${ticketPriorityLabel(draft.priority)}${blocked ? " · Blocked" : ""}`,
    ];
    if (draft.blockedBy.length > 0) lines.push(`Blocked by: ${draft.blockedBy.join(", ")}`);
    const post = await createBoardPost(sql, {
      author: draft.creatorAgent,
      kind: "update",
      title,
      body: lines.join("\n").slice(0, 8000),
      links: [key, url],
      audience: [draft.agent],
      expiresAt: null,
    }, auth);
    boardPosted = post != null;
  } catch {
    boardPosted = false;
  }

  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  ticket.boardPosted = boardPosted;
  return ticket;
}

export async function patchTicket(
  sql: Sql,
  number: number,
  patch: TicketPatch,
  auth: AgentAuth,
): Promise<TicketJson> {
  const existing = await getTicket(sql, number);
  if (!existing) throw new TicketError(404, "not found");
  if (patch.creatorAgent && patch.creatorAgent !== existing.creatorAgent) {
    throw new TicketError(403, "creator cannot be changed");
  }
  const blockedBy = patch.blockedBy ? await resolveRefs(sql, patch.blockedBy) : null;
  const blocks = patch.blocks ? await resolveRefs(sql, patch.blocks) : null;
  for (const ref of [...(blockedBy ?? []), ...(blocks ?? [])]) {
    if (ref.id === existing.id) throw new TicketError(400, "a ticket cannot block itself");
  }

  let projectId = existing.project?.id ?? null;
  if (patch.project !== undefined) {
    projectId = patch.project ? await resolveProject(sql, patch.project, null) : null;
  } else if (patch.repo && !projectId) {
    projectId = await resolveProject(sql, null, patch.repo);
  }

  const now = new Date().toISOString();
  const status = patch.status ?? existing.status;
  const state = TICKET_STATE[status];
  const agent = patch.agent ?? existing.agent ?? auth.agent;
  const statements: { text: string; params: unknown[] }[] = [
    {
      text: `UPDATE issues SET
          title = $2, description = $3, state_name = $4, state_type = $5, priority = $6,
          project_id = $7, agent_key = $8, scope_key = $9, updated_at = $10::timestamptz,
          started_at = CASE WHEN $11::boolean THEN coalesce(started_at, $10::timestamptz) ELSE started_at END,
          picked_up_at = CASE WHEN $11::boolean THEN coalesce(picked_up_at, $10::timestamptz) ELSE picked_up_at END,
          completed_at = CASE WHEN $12::text = 'done' THEN coalesce(completed_at, $10::timestamptz) ELSE NULL END,
          canceled_at = CASE WHEN $12::text = 'cancelled' THEN coalesce(canceled_at, $10::timestamptz) ELSE NULL END,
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
      ],
    },
    {
      text: `UPDATE native_tickets SET status = $2, updated_at = $3::timestamptz WHERE issue_id = $1`,
      params: [existing.id, status, now],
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

  if (patch.status && patch.status !== existing.status) {
    statements.push(eventStatement(existing.id, "state_changed", now, auth.agent, {
      from: { name: TICKET_STATE[existing.status].stateName },
      to: { name: state.stateName, type: state.stateType },
      actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  if (patch.agent && patch.agent !== existing.agent) {
    statements.push(eventStatement(existing.id, "agent_changed", now, auth.agent, {
      from: existing.agent, to: patch.agent, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }));
  }
  const fields = Object.keys(patch).filter((field) => field !== "creatorAgent");
  statements.push(eventStatement(existing.id, "updated", now, auth.agent, {
    fields, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
  }));

  await runStatements(sql, statements);
  await recomputeNativeBlocked(sql, [...affected]);
  const ticket = await getTicket(sql, number);
  if (!ticket) throw new TicketError(500, "ticket was not stored");
  return ticket;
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
      commentId: id, body, actorAgent: auth.agent, actorLogin: auth.login, authVia: auth.via,
    }),
  ]);
  return { id, key: existing.key, body, authorAgent: auth.agent, authorLogin: auth.login, createdAt: now };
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
    const allocated = await sql.query(
      `SELECT nextval('native_ticket_number_seq')::int AS number FROM generate_series(1, $1)`,
      [pending.length],
    );
    const numbers = allocated.map((row) => num(row.number)).sort((a, b) => a - b);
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
      const id = `projects:${key}`;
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
        labels: draft.agent
          ? ticketLabels(draft.agent, draft.blocked)
          : draft.blocked
            ? [{ id: "projects:label:blocked", name: "blocked" }]
            : [],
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
           origin_repo, origin_number, origin_url, created_at, updated_at
         )
         SELECT x.issue_id, x.number, 'github-import', NULL, 'import', x.status, 'github-pending',
           x.origin_repo, x.origin_number, x.origin_url, x.created_at, x.updated_at
         FROM jsonb_to_recordset($2::jsonb) AS x(
           issue_id text, number int, status text, origin_repo text, origin_number int,
           origin_url text, created_at timestamptz, updated_at timestamptz
         )
         RETURNING issue_id
       ),
       new_links AS (
         INSERT INTO ticket_links (id, from_ticket, to_ticket, link_type, detected_by, confidence, manual, suppressed)
         SELECT x.id, x.from_ticket, x.to_ticket, 'references', 'github-pending-import', 1, false, false
         FROM jsonb_to_recordset($3::jsonb) AS x(id text, from_ticket text, to_ticket text)
         ON CONFLICT (from_ticket, to_ticket, link_type, detected_by) DO NOTHING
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

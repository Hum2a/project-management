import { isTicketType, parseTicketDueDate, parseTicketEstimate } from "@pm/core";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";

/** Trusted server-resolved identifiers only. Never let a client choose a role,
 * SQL fragment, or principal. Each statement rechecks the actual membership,
 * project assignment, active space and same-account native ticket relation. */
export interface PrivateTicketScope {
  account: string;
  userId: string;
  spaceId: string;
  projectId: string;
}

const scopeSql = `SELECT p.account_id, p.id AS project_id, p.slug, m.role
  FROM account_spaces s
  JOIN space_memberships m ON m.account_id=s.account_id AND m.space_id=s.id AND m.user_id=$2
  JOIN space_project_assignments a ON a.account_id=s.account_id AND a.space_id=s.id
  JOIN projects p ON p.account_id=a.account_id AND p.id=a.project_id AND p.archived_at IS NULL
  WHERE s.account_id=$1::uuid AND s.id=$3::uuid AND p.id=$4 AND s.archived_at IS NULL`;

// Deliberately exclude provider mirrors/imports, repo-linked records and
// archived/deleted rows. Never traverse or return cross-resource links.
const nativeSql = `JOIN issues i ON i.account_id=v.account_id AND i.project_id=v.project_id
    AND i.source_kind='projects' AND i.source_id='projects'
    AND i.deleted_at IS NULL AND i.archived_at IS NULL AND i.scope_key IS NULL
    AND i.raw->>'repo' IS NULL
  JOIN native_tickets n ON n.account_id=i.account_id AND n.issue_id=i.id
    AND n.origin='api' AND n.origin_repo IS NULL AND n.origin_number IS NULL
    AND n.origin_id IS NULL AND n.origin_identifier IS NULL AND n.origin_url IS NULL
    AND n.deleted_at IS NULL AND n.archived_at IS NULL
    AND i.identifier='PRJ-' || n.number::text`;

const baseParams = (s: PrivateTicketScope) => [s.account, s.userId, s.spaceId, s.projectId];
function ticket(row: Record<string, unknown>) {
  return { key: String(row.identifier), title: text(row.title), status: String(row.status), updatedAt: text(row.updated_at) };
}

export async function listPrivateNativeTickets(sql: Sql, scope: PrivateTicketScope, limit: number, offset: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql})
    SELECT v.project_id AS visible_project, t.identifier, t.title, t.status, t.updated_at
    FROM visible v LEFT JOIN LATERAL (
      SELECT i.identifier,i.title,n.status,i.updated_at,n.number FROM visible v
      ${nativeSql}
      ORDER BY n.number LIMIT $5 OFFSET $6
    ) t ON true ORDER BY t.number`, [...baseParams(scope), limit + 1, offset]);
  if (!rows.length) return null;
  const visible = rows.filter(row => row.identifier !== null);
  return { tickets: visible.slice(0, limit).map(ticket), nextOffset: visible.length > limit && offset + limit <= 10_000 ? offset + limit : null };
}

export async function getPrivateNativeTicket(sql: Sql, scope: PrivateTicketScope, number: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql})
    SELECT i.identifier,i.title,n.status,i.updated_at FROM visible v ${nativeSql} WHERE n.number=$5`, [...baseParams(scope), number]);
  return rows[0] ? ticket(rows[0]) : null;
}

function safeTimestamp(value: unknown): string | null {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** An explicit, closed-rehearsal extension of the native summary projection.
 * No arbitrary description/body, raw provider fields, links, people, related
 * resources, history, or attachments. The exact same scope and native filters
 * are evaluated in one restricted SQL statement. */
export async function getPrivateNativeTicketDetail(sql: Sql, scope: PrivateTicketScope, number: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql})
    SELECT i.identifier,i.title,n.status,i.updated_at,i.ticket_type,i.priority,i.estimate,i.due_date,
      n.created_at,i.completed_at FROM visible v ${nativeSql} WHERE n.number=$5`, [...baseParams(scope), number]);
  const row = rows[0];
  if (!row) return null;
  const due = parseTicketDueDate(row.due_date);
  const estimate = parseTicketEstimate(row.estimate);
  return { ...ticket(row), updatedAt: safeTimestamp(row.updated_at),
    type: isTicketType(row.ticket_type) ? row.ticket_type : null,
    priority: typeof row.priority === "number" && Number.isInteger(row.priority) && row.priority >= 0 && row.priority <= 4 ? row.priority : null,
    estimate: estimate.ok ? estimate.value : null,
    dueDate: due.ok ? due.value : null,
    createdAt: safeTimestamp(row.created_at),
    completedAt: safeTimestamp(row.completed_at),
  };
}

/** Bounded confidential native text, requested separately from the detail
 * metadata. The canonical body is issues.description, set from draft.body by
 * the native ticket creator. SQL bounds the transferred value before it
 * leaves the existing restricted role; no provider or other resource read. */
const HUMAN_BODY_LIMIT = 4000;
export async function getPrivateNativeTicketBody(sql: Sql, scope: PrivateTicketScope, number: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql})
    SELECT i.identifier,coalesce(left(i.description,$6),'') AS body,
      coalesce(char_length(i.description),0)>$6 AS truncated
      FROM visible v ${nativeSql} WHERE n.number=$5`, [...baseParams(scope), number, HUMAN_BODY_LIMIT]);
  const row = rows[0];
  if (!row || typeof row.identifier !== "string" || row.identifier !== "PRJ-" + number ||
    typeof row.body !== "string" || row.body.length > HUMAN_BODY_LIMIT * 2 || Array.from(row.body).length > HUMAN_BODY_LIMIT ||
    typeof row.truncated !== "boolean") return null;
  return { key: row.identifier, body: row.body, truncated: row.truncated };
}

/** Bounded confidential comment text, requested separately from ticket
 * metadata and description. The same restricted statement checks current
 * membership, space, project mapping and native provenance; comments are
 * bounded per field and page, deleted rows are excluded, and only inert
 * author/body/time fields leave SQL (never provider ids, URLs or raw JSON). */
const HUMAN_COMMENT_LIMIT = 2000;
export async function listPrivateNativeTicketComments(sql: Sql, scope: PrivateTicketScope, number: number, limit: number, offset: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql}),
    visible_ticket AS MATERIALIZED (
      SELECT i.account_id, i.id AS issue_id, i.identifier
      FROM visible v ${nativeSql} WHERE n.number=$5
    ), page AS MATERIALIZED (
      SELECT c.id, c.user_name, c.author_agent, c.body, c.created_at
      FROM visible_ticket t
      JOIN comments c ON c.account_id=t.account_id AND c.issue_id=t.issue_id
      WHERE c.deleted_at IS NULL
      ORDER BY c.created_at ASC NULLS LAST, c.id ASC
      LIMIT $6 OFFSET $8
    )
    SELECT t.identifier, p.id, p.user_name, p.author_agent,
      coalesce(left(p.body,$7),'') AS body,
      coalesce(char_length(p.body),0)>$7 AS truncated,
      p.created_at
    FROM visible_ticket t LEFT JOIN page p ON true
    ORDER BY p.created_at ASC NULLS LAST, p.id ASC`,
  [...baseParams(scope), number, limit + 1, HUMAN_COMMENT_LIMIT, offset]);
  if (!rows.length || typeof rows[0]?.identifier !== "string") return null;
  const visible = rows.filter((row) => row.id !== null);
  if (visible.some((row) => typeof row.body !== "string" || Array.from(row.body).length > HUMAN_COMMENT_LIMIT)) return null;
  return {
    comments: visible.slice(0, limit).map((row) => ({
      body: String(row.body),
      authorName: text(row.user_name),
      authorAgent: text(row.author_agent),
      truncated: row.truncated === true,
      createdAt: safeTimestamp(row.created_at),
    })),
    nextOffset: visible.length > limit && offset + limit <= 10_000 ? offset + limit : null,
  };
}

/** Rehearsal title-only write: no agent impersonation, provider forwarding,
 * status transitions, relation edits/recomputation or watcher notifications.
 * Decline records with relations/parent/children and any explicitly restricted
 * project. Scope rows and both canonical native rows are locked in the same
 * statement; audit and native timeline event are atomic with both timestamps. */
export async function renamePrivateNativeTicket(sql: Sql, scope: PrivateTicketScope, number: number, title: string, actorEmail: string, actorName: string) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (
      ${scopeSql} AND m.role IN ('editor','admin')
        AND pm_space_lock_project(p.account_id,p.id)
    ), eligible AS MATERIALIZED (
      SELECT i.account_id,i.id,i.identifier,i.title,n.status
      FROM visible v ${nativeSql}
      WHERE n.number=$5 AND i.parent_id IS NULL
        AND pm_space_ticket_rename_safe(i.account_id,i.id,i.identifier,v.slug)
      FOR UPDATE OF i,n
    ), changed AS (
      UPDATE issues i SET title=$6,updated_at=now(),synced_at=now()
      FROM eligible e WHERE i.account_id=e.account_id AND i.id=e.id
      RETURNING i.account_id,i.id,i.identifier,i.title AS new_title,e.title AS old_title,e.status,i.updated_at
    ), native_updated AS (
      UPDATE native_tickets n SET updated_at=c.updated_at
      FROM changed c WHERE n.account_id=c.account_id AND n.issue_id=c.id
      RETURNING n.issue_id
    ), audit AS MATERIALIZED (
      SELECT pm_space_log_rename(account_id,id,identifier,$2,$7,$3::uuid,$4) AS ok FROM changed
    ), event AS (
      INSERT INTO issue_events(account_id,issue_id,event_type,occurred_at,actor_id,actor_name,source,external_id,payload,source_id,source_kind,raw)
      SELECT account_id,id,'updated',updated_at,'projects:user:' || $2,$8,'projects',$9,
        jsonb_build_object('fields',jsonb_build_array('title'),'changes',jsonb_build_object('title',jsonb_build_object('from',old_title,'to',new_title))),
        'projects','projects','{}'::jsonb FROM changed
    ) SELECT c.identifier,c.new_title AS title,c.status,c.updated_at FROM changed c
      JOIN native_updated n ON n.issue_id=c.id JOIN audit ON audit.ok`, [...baseParams(scope), number, title, actorEmail, actorName, `projects:event:${crypto.randomUUID()}`]);
  return rows[0] ? ticket(rows[0]) : null;
}

/** Only native relation edges whose two endpoints are in the same selected
 * explicitly mapped project. The restricted role's RLS independently checks
 * both endpoints and the native edge marker. Provider/raw fields, hidden
 * peers, counts including hidden edges, URLs and writes are not exposed. */
const relationKinds = new Set(["blocks", "blockedBy", "related", "duplicateOf", "duplicates"]);
export async function listPrivateNativeTicketRelations(sql: Sql, scope: PrivateTicketScope, number: number, limit: number, offset: number) {
  const rows = await sql.query(`WITH visible AS MATERIALIZED (${scopeSql}),
    eligible AS MATERIALIZED (
      SELECT i.account_id,i.id,i.identifier,n.number FROM visible v ${nativeSql}
    ), selected AS MATERIALIZED (
      SELECT account_id,id,identifier FROM eligible WHERE number=$5
    ), edges AS (
      SELECT DISTINCT peer.identifier AS peer_key,peer.number AS peer_number,
        CASE WHEN r.type='related' THEN 'related'
          WHEN r.type='duplicate' THEN CASE WHEN r.issue_id=t.id THEN 'duplicateOf' ELSE 'duplicates' END
          WHEN (r.issue_id=t.id AND r.direction='incoming') OR (r.related_issue_id=t.id AND r.direction='outgoing')
            THEN 'blockedBy' ELSE 'blocks' END AS kind
      FROM selected t
      JOIN issue_relations r ON r.account_id=t.account_id AND (r.issue_id=t.id OR r.related_issue_id=t.id)
      JOIN eligible peer ON peer.account_id=t.account_id AND peer.id=CASE WHEN r.issue_id=t.id THEN r.related_issue_id ELSE r.issue_id END
      WHERE peer.id<>t.id AND ((r.type='blocks' AND r.direction IN ('incoming','outgoing'))
        OR (r.type IN ('related','duplicate') AND r.direction='outgoing'))
    ), page AS (
      SELECT peer_key,peer_number,kind FROM edges ORDER BY peer_number,kind LIMIT $6 OFFSET $7
    )
    SELECT t.identifier,p.peer_key,p.kind FROM selected t LEFT JOIN page p ON true ORDER BY p.peer_number,p.kind`,
  [...baseParams(scope), number, limit + 1, offset]);
  if (!rows.length || rows[0]?.identifier !== "PRJ-" + number) return null;
  const visible = rows.filter(row => row.peer_key !== null);
  if (visible.some(row => typeof row.peer_key !== "string" || !/^PRJ-[1-9]\d{0,9}$/.test(row.peer_key)
    || row.peer_key === "PRJ-" + number || typeof row.kind !== "string" || !relationKinds.has(row.kind))) return null;
  return {
    key: "PRJ-" + number,
    relations: visible.slice(0, limit).map(row => ({ key: String(row.peer_key), kind: String(row.kind) })),
    nextOffset: visible.length > limit && offset + limit <= 10_000 ? offset + limit : null,
  };
}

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
import { allocateTicketNumbers, eventStatement, nativeIdPrefix, resolveProject, TICKET_SITE, recomputeNativeBlocked, watcherUnion } from "./tickets-shared.ts";

/** Ticket importers (PRJ-755 split). */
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

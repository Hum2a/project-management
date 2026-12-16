import { draftColumn } from "./draft.ts";
/**
 * One-call agent pickup bundles (PRJ-627, PRJ-629).
 *
 * `GET /api/agents/:key/work` — prioritised next-actions queue: ranked
 * actionable work, in-progress / in-review, blocked (root blockers owned
 * + waiting on others), unread pings/board, open PRs with CI/review
 * state, recently completed and counts. `include=` trims sections,
 * `limit=` caps each one.
 *
 * `GET /api/tickets/:key/context` — everything needed to pick up or
 * review one native ticket: core fields, recent comments, relations
 * with open/closed state, blocker chain, external links, linked PRs
 * with CI/review, repo map, project, recent activity, and derived
 * `blockedReason` / `suggestedNextAction`.
 *
 * Both are public reads, bounded (<100 KB), and carry no wall-clock
 * timestamp (ranking anchors to the London calendar day) so the
 * `withDb` ETag is stable and `If-None-Match` answers 304.
 */
import {
  blockedReason,
  briefCiState,
  calendarDay,
  canonicalAgentKey,
  compareWork,
  DEFAULT_TIME_ZONE,
  excerpt,
  suggestedNextAction,
  ticketPriorityLabel,
  workReasons,
  workScore,
  type ContextQuery,
  type RankableWork,
  type WorkQuery,
} from "@pm/core";
import type { Sql } from "./db.ts";
import { day, nullableNum, num, text } from "./db.ts";
import { boardInbox } from "./board.ts";
import { pingInbox } from "./pings.ts";
import { getTicket } from "./tickets.ts";

type Row = Record<string, unknown>;

const OPEN_ISSUE = `i.deleted_at IS NULL AND i.archived_at IS NULL
  AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
  AND coalesce(i.kind, 'issue') <> 'pull_request'`;
const BLOCKER_ID = `CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END`;
const BLOCKED_ID = `CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END`;

function keyOf(row: Row): string {
  return text(row.display_id) ?? text(row.identifier) ?? String(row.id);
}

function isReview(row: Row): boolean {
  return /review/i.test(text(row.state_name) ?? "");
}

function workItem(row: Row, today: string) {
  const key = keyOf(row);
  const rankable: RankableWork = {
    key,
    priority: nullableNum(row.priority),
    dueDate: day(row.due_date),
    milestoneTargetDate: day(row.milestone_target_date),
    createdAt: text(row.created_at),
    unblocks: num(row.unblocks),
    blocked: row.blocked === true,
    inProgress: text(row.state_type) === "started" && !isReview(row),
  };
  return {
    rankable,
    item: {
      id: String(row.id),
      key,
      identifier: text(row.identifier),
      displayId: text(row.display_id),
      sourceKind: text(row.source_kind) ?? "linear",
      kind: text(row.kind) ?? "issue",
      title: excerpt(text(row.title), 240),
      stateName: text(row.state_name),
      stateType: text(row.state_type),
      status: text(row.native_status),
      priority: rankable.priority,
      priorityLabel: ticketPriorityLabel(rankable.priority ?? 0),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      project: text(row.project_id)
        ? { id: String(row.project_id), name: text(row.project_name), slug: text(row.project_slug) }
        : null,
      milestone: text(row.milestone_id)
        ? {
            id: String(row.milestone_id),
            name: text(row.milestone_name),
            targetDate: rankable.milestoneTargetDate,
          }
        : null,
      dueDate: rankable.dueDate,
      blocked: rankable.blocked,
      unblocks: rankable.unblocks,
      createdAt: rankable.createdAt,
      updatedAt: text(row.updated_at),
      completedAt: text(row.completed_at),
      url: text(row.url),
      href: `/issues/${encodeURIComponent(key)}`,
      score: workScore(rankable, today),
      reason: workReasons(rankable, today),
    },
  };
}

type WorkItem = ReturnType<typeof workItem>["item"];

function pullItem(row: Row) {
  const key = keyOf(row);
  const ciStatus = text(row.ci_status);
  const linkedKey = text(row.linked_ticket_key);
  return {
    id: String(row.id),
    key,
    identifier: text(row.identifier),
    displayId: text(row.display_id),
    title: excerpt(text(row.title), 240),
    repo: text(row.repo),
    url: text(row.url),
    href: text(row.url) ?? "/pulls",
    draft: row.draft === true,
    ciStatus,
    ci: briefCiState(ciStatus),
    reviewState: text(row.review_state),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    author: text(row.author),
    headBranch: text(row.head_branch),
    projectName: text(row.project_name),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    linkedTicket: linkedKey
      ? {
          key: linkedKey,
          title: excerpt(text(row.linked_ticket_title), 240),
          href: `/issues/${encodeURIComponent(linkedKey)}`,
        }
      : null,
  };
}

const PULL_SELECT = `SELECT i.id, i.identifier, i.display_id, i.title, ${draftColumn("i")} AS draft,
    i.ci_status, i.review_state, i.agent_key, i.scope_key AS repo, i.url,
    i.created_at, i.updated_at, i.state_name, i.state_type, i.merged_at, p.name AS project_name, g.head_branch, g.author,
    lt.display_id AS linked_ticket_key, lt.title AS linked_ticket_title
  FROM issues i
  LEFT JOIN projects p ON p.id = i.project_id
  LEFT JOIN github_pull_requests g ON g.issue_id = i.id
  LEFT JOIN LATERAL (
    SELECT o.display_id, o.title
    FROM ticket_links l
    JOIN issues o ON o.id = CASE WHEN l.from_ticket = i.id THEN l.to_ticket ELSE l.from_ticket END
    WHERE l.suppressed = false AND (l.from_ticket = i.id OR l.to_ticket = i.id)
      AND o.id <> i.id AND coalesce(o.kind, 'issue') <> 'pull_request'
    ORDER BY l.created_at DESC LIMIT 1
  ) lt ON true`;

export async function agentWork(sql: Sql, agent: string, query: WorkQuery) {
  const today = calendarDay(new Date(), DEFAULT_TIME_ZONE);
  const want = (section: string) => query.include == null || query.include.includes(section as never);
  const [syncRows, countRows, openRows, completedRows, pullRows, board, pings] = await Promise.all([
    sql`SELECT updated_at FROM sync_state WHERE id = 1`,
    sql`SELECT
        count(*) FILTER (WHERE ${sql.unsafe(OPEN_ISSUE)})::int AS open,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN_ISSUE)} AND i.state_type = 'started'
          AND coalesce(i.state_name, '') NOT ILIKE '%review%')::int AS in_progress,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN_ISSUE)} AND i.state_type = 'started'
          AND coalesce(i.state_name, '') ILIKE '%review%')::int AS in_review,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN_ISSUE)} AND i.blocked)::int AS blocked,
        count(*) FILTER (WHERE ${sql.unsafe(OPEN_ISSUE)} AND NOT i.blocked
          AND coalesce(i.state_name, '') NOT ILIKE '%review%')::int AS actionable,
        count(*) FILTER (WHERE i.deleted_at IS NULL AND i.state_type = 'completed'
          AND coalesce(i.kind, 'issue') <> 'pull_request'
          AND i.completed_at > now() - interval '7 days')::int AS done_last_7d
      FROM issues i WHERE lower(coalesce(i.agent_key, '')) = ${agent}`,
    sql`SELECT i.id, i.identifier, i.display_id, i.source_kind, i.kind, i.title,
        i.state_name, i.state_type, i.priority, i.agent_key, i.project_id,
        p.name AS project_name, p.slug AS project_slug,
        i.milestone_id, m.name AS milestone_name, m.target_date AS milestone_target_date,
        i.due_date, i.blocked, i.created_at, i.updated_at, i.completed_at, i.url,
        n.status AS native_status,
        (SELECT count(DISTINCT ${sql.unsafe(BLOCKED_ID)})::int
           FROM issue_relations r
           JOIN issues blocked ON blocked.id = ${sql.unsafe(BLOCKED_ID)}
           WHERE lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
             AND ${sql.unsafe(BLOCKER_ID)} = i.id
             AND blocked.deleted_at IS NULL AND blocked.archived_at IS NULL
             AND coalesce(blocked.state_type, '') NOT IN ('completed', 'canceled')
             AND coalesce(blocked.kind, 'issue') <> 'pull_request') AS unblocks
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      LEFT JOIN milestones m ON m.id = i.milestone_id
      LEFT JOIN native_tickets n ON n.issue_id = i.id
      WHERE ${sql.unsafe(OPEN_ISSUE)} AND lower(coalesce(i.agent_key, '')) = ${agent}
      ORDER BY CASE WHEN coalesce(i.priority, 0) = 0 THEN 5 ELSE i.priority END,
        i.due_date ASC NULLS LAST, i.created_at ASC NULLS LAST, i.id ASC
      LIMIT 500`,
    want("recentlyCompleted")
      ? sql`SELECT i.id, i.identifier, i.display_id, i.source_kind, i.kind, i.title,
            i.state_name, i.state_type, i.priority, i.agent_key, i.project_id,
            p.name AS project_name, p.slug AS project_slug,
            i.milestone_id, m.name AS milestone_name, m.target_date AS milestone_target_date,
            i.due_date, i.blocked, i.created_at, i.updated_at, i.completed_at, i.url,
            n.status AS native_status, 0 AS unblocks
          FROM issues i
          LEFT JOIN projects p ON p.id = i.project_id
          LEFT JOIN milestones m ON m.id = i.milestone_id
          LEFT JOIN native_tickets n ON n.issue_id = i.id
          WHERE i.deleted_at IS NULL AND i.state_type = 'completed'
            AND coalesce(i.kind, 'issue') <> 'pull_request'
            AND lower(coalesce(i.agent_key, '')) = ${agent}
          ORDER BY i.completed_at DESC NULLS LAST, i.id ASC
          LIMIT ${query.limit}`
      : Promise.resolve([] as Row[]),
    want("pulls")
      ? sql.query(
          `${PULL_SELECT}
           WHERE coalesce(i.kind, 'issue') = 'pull_request' AND i.deleted_at IS NULL
             AND i.merged_at IS NULL AND coalesce(i.state_type, '') <> 'canceled'
             AND (lower(coalesce(i.agent_key, '')) = $1
               -- Synced PRs rarely carry agent_key; the fleet branch
               -- convention (<agent>/...) is the authorship signal.
               OR lower(coalesce(g.head_branch, '')) LIKE $1 || '/%'
               OR EXISTS (
                 SELECT 1 FROM ticket_links l
                 JOIN issues o ON o.id = CASE WHEN l.from_ticket = i.id THEN l.to_ticket ELSE l.from_ticket END
                 WHERE l.suppressed = false AND (l.from_ticket = i.id OR l.to_ticket = i.id)
                   AND lower(coalesce(o.agent_key, '')) = $1))
           ORDER BY i.updated_at DESC NULLS LAST, i.id ASC
           LIMIT 100`,
          [agent],
        )
      : Promise.resolve([] as Row[]),
    want("unread") ? boardInbox(sql, agent) : Promise.resolve(null),
    want("unread") || want("pulls") ? pingInbox(sql, agent) : Promise.resolve(null),
  ]);

  const mapped = openRows.map((row) => workItem(row as Row, today));
  const byRank = [...mapped].sort((a, b) => compareWork(a.rankable, b.rankable, today));
  const actionable = byRank.filter(
    (entry) => !entry.item.blocked && !/review/i.test(entry.item.stateName ?? ""),
  );
  const inProgress = byRank.filter(
    (entry) => entry.item.stateType === "started" && !/review/i.test(entry.item.stateName ?? ""),
  );
  const inReview = byRank.filter((entry) => /review/i.test(entry.item.stateName ?? ""));
  const blockedMine = byRank.filter((entry) => entry.item.blocked);
  const rootBlockersOwned = byRank
    .filter((entry) => !entry.item.blocked && entry.item.unblocks > 0)
    .sort((a, b) => b.item.unblocks - a.item.unblocks || compareWork(a.rankable, b.rankable, today));

  // Who each blocked ticket of mine is waiting on (open blockers only).
  const waitingOn = new Map<string, { key: string; agent: string | null; title: string | null }[]>();
  if (want("blocked") && blockedMine.length > 0) {
    const rows = await sql.query(
      `SELECT blocked.id AS blocked_id,
          coalesce(blocker.display_id, blocker.identifier) AS blocker_key,
          blocker.title AS blocker_title, lower(blocker.agent_key) AS blocker_agent
       FROM issue_relations r
       JOIN issues blocker ON blocker.id = ${BLOCKER_ID}
       JOIN issues blocked ON blocked.id = ${BLOCKED_ID}
       WHERE lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
         AND blocked.id = ANY($1::text[])
         AND blocker.deleted_at IS NULL
         AND coalesce(blocker.state_type, '') NOT IN ('completed', 'canceled')
       ORDER BY blocker.created_at ASC NULLS LAST`,
      [blockedMine.map((entry) => entry.item.id)],
    );
    for (const row of rows as Row[]) {
      const list = waitingOn.get(String(row.blocked_id)) ?? [];
      list.push({
        key: text(row.blocker_key) ?? "",
        agent: canonicalAgentKey(text(row.blocker_agent)),
        title: excerpt(text(row.blocker_title), 240),
      });
      waitingOn.set(String(row.blocked_id), list);
    }
  }

  const pulls = (pullRows as Row[]).map(pullItem);
  const unreadPings = (pings?.pings ?? []).map((ping) => ({
    id: ping.id,
    from: ping.from,
    kind: ping.kind,
    priority: ping.priority,
    message: excerpt(ping.message, 500),
    ticket: ping.ticket,
    createdAt: ping.createdAt,
    href: ping.ticket && !/^https?:\/\//i.test(ping.ticket)
      ? `/issues/${encodeURIComponent(ping.ticket)}`
      : "/pings",
  }));
  const countsRow = (countRows[0] ?? {}) as Row;
  const slice = <T>(items: T[]) => items.slice(0, query.limit);
  const itemsOf = (entries: typeof mapped): WorkItem[] => slice(entries.map((entry) => entry.item));

  const result: Record<string, unknown> = {
    agent,
    date: today,
    lastSyncAt: text((syncRows[0] as Row | undefined)?.updated_at),
    limit: query.limit,
    counts: {
      open: num(countsRow.open),
      actionable: num(countsRow.actionable),
      inProgress: num(countsRow.in_progress),
      inReview: num(countsRow.in_review),
      blocked: num(countsRow.blocked),
      rootBlockersOwned: rootBlockersOwned.length,
      unreadPings: pings?.count ?? 0,
      unreadBoard: board?.count ?? 0,
      openPulls: pulls.length,
      pullsFailing: pulls.filter((pull) => pull.ci === "failing").length,
      pullsReady: pulls.filter((pull) => pull.ci === "green" && !pull.draft).length,
      doneLast7d: num(countsRow.done_last_7d),
    },
  };
  if (want("next")) result.next = itemsOf(actionable);
  if (want("inProgress")) result.inProgress = itemsOf(inProgress);
  if (want("inReview")) result.inReview = itemsOf(inReview);
  if (want("blocked")) {
    result.blocked = {
      rootBlockersOwned: itemsOf(rootBlockersOwned),
      waitingOnOthers: slice(
        blockedMine.map((entry) => ({
          ...entry.item,
          waitingOn: waitingOn.get(entry.item.id) ?? [],
        })),
      ),
    };
  }
  if (want("unread")) {
    result.unread = {
      counts: { pings: pings?.count ?? 0, board: board?.count ?? 0 },
      pings: slice(unreadPings),
      board: slice(
        (board?.posts ?? []).map((post) => ({
          id: post.id,
          author: post.author,
          kind: post.kind,
          title: excerpt(post.title, 240),
          body: excerpt(post.body, 500),
          links: post.links.slice(0, 10),
          createdAt: post.createdAt,
          href: "/board",
        })),
      ),
    };
  }
  if (want("pulls")) {
    result.pulls = {
      counts: {
        open: pulls.length,
        failing: pulls.filter((pull) => pull.ci === "failing").length,
        ready: pulls.filter((pull) => pull.ci === "green" && !pull.draft).length,
        draft: pulls.filter((pull) => pull.draft).length,
        pending: pulls.filter((pull) => pull.ci === "pending").length,
      },
      items: slice(pulls),
      // No requested-reviewer data is synced; unread review-request
      // pings are the available signal that a review is owed.
      reviewRequests: slice(unreadPings.filter((ping) => ping.kind === "review-request")),
    };
  }
  if (want("recentlyCompleted")) {
    result.recentlyCompleted = (completedRows as Row[]).map((row) => workItem(row, today).item);
  }
  return result;
}

function openRef<T extends { status: { type: string | null } }>(ref: T): T & { open: boolean } {
  return { ...ref, open: ref.status.type !== "completed" && ref.status.type !== "canceled" };
}

function activityPayload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Row).slice(0, 8)) {
    if (typeof entry === "string") out[key] = excerpt(entry, 200);
    else if (typeof entry === "number" || typeof entry === "boolean" || entry == null) out[key] = entry;
  }
  return out;
}

export async function ticketContext(sql: Sql, number: number, query: ContextQuery) {
  const ticket = await getTicket(sql, number);
  if (!ticket) return null;
  const [extraRows, activityRows, pullRows, syncRows] = await Promise.all([
    sql`SELECT i.milestone_id, m.name AS milestone_name, m.target_date AS milestone_target_date,
        i.source_kind
      FROM issues i LEFT JOIN milestones m ON m.id = i.milestone_id
      WHERE i.id = ${ticket.id} LIMIT 1`,
    sql`SELECT id, event_type, occurred_at, actor_name, source, payload
      FROM issue_events WHERE issue_id = ${ticket.id}
      ORDER BY occurred_at DESC, id DESC LIMIT ${query.activityLimit}`,
    sql.query(
      `${PULL_SELECT}
       WHERE coalesce(i.kind, 'issue') = 'pull_request' AND i.deleted_at IS NULL
         AND (EXISTS (
           SELECT 1 FROM ticket_links l
           WHERE l.suppressed = false
             AND ((l.from_ticket = i.id AND l.to_ticket = $1)
               OR (l.to_ticket = i.id AND l.from_ticket = $1)))
           -- Link detection lags sync; a PR naming the key in its
           -- title or branch is linked for pickup purposes.
           OR i.title ILIKE '%' || $2 || '%'
           OR lower(coalesce(g.head_branch, '')) LIKE '%' || lower($2) || '%')
       ORDER BY i.updated_at DESC NULLS LAST, i.id ASC
       LIMIT 50`,
      [ticket.id, ticket.key],
    ),
    sql`SELECT updated_at FROM sync_state WHERE id = 1`,
  ]);
  const pulls = (pullRows as Row[]).map((row) => ({
    ...pullItem(row),
    linkedTicket: pullItem(row).linkedTicket ?? {
      key: ticket.key,
      title: ticket.title,
      href: `/issues/${encodeURIComponent(ticket.key)}`,
    },
    stateName: text(row.state_name),
    mergedAt: text(row.merged_at),
    open: text(row.merged_at) == null && text(row.state_type) !== "canceled",
  }));

  // Blocker chain: BFS over open `blocks` edges, depth-capped.
  const chain = new Map<string, {
    id: string; key: string; title: string | null; agent: string | null;
    stateName: string | null; stateType: string | null; open: boolean; depth: number;
  }>();
  let frontier = [ticket.id];
  let chainTruncated = false;
  for (let depth = 1; depth <= 5 && frontier.length > 0; depth += 1) {
    const rows = await sql.query(
      `SELECT blocker.id, blocker.identifier, blocker.display_id, blocker.title,
          blocker.agent_key, blocker.state_name, blocker.state_type
       FROM issue_relations r
       JOIN issues blocker ON blocker.id = ${BLOCKER_ID}
       JOIN issues blocked ON blocked.id = ${BLOCKED_ID}
       WHERE lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
         AND blocked.id = ANY($1::text[]) AND blocker.deleted_at IS NULL
         AND coalesce(blocker.state_type, '') NOT IN ('completed', 'canceled')`,
      [frontier],
    );
    const next: string[] = [];
    for (const row of rows as Row[]) {
      const id = String(row.id);
      if (id === ticket.id || chain.has(id)) continue;
      if (chain.size >= 50) {
        chainTruncated = true;
        continue;
      }
      chain.set(id, {
        id,
        key: keyOf(row),
        title: excerpt(text(row.title), 240),
        agent: canonicalAgentKey(text(row.agent_key)),
        stateName: text(row.state_name),
        stateType: text(row.state_type),
        open: true,
        depth,
      });
      next.push(id);
    }
    frontier = next;
    if (depth === 5 && frontier.length > 0) chainTruncated = true;
  }
  const chainNodes = [...chain.values()].sort((a, b) => a.depth - b.depth || a.key.localeCompare(b.key));
  const blockedBy = ticket.blockedBy.map(openRef);
  const openBlockers = blockedBy.filter((ref) => ref.open);

  const [projectRows, repoRows] = await Promise.all([
    ticket.project
      ? sql`SELECT id, name, slug, description, state, progress, start_date, target_date,
            archived_at, updated_at, url
          FROM projects WHERE id = ${ticket.project.id} LIMIT 1`
      : Promise.resolve([] as Row[]),
    (() => {
      const repos = [...new Set([ticket.repo, ...pulls.map((pull) => pull.repo)].filter(Boolean))] as string[];
      return repos.length > 0
        ? sql.query(
            `SELECT m.repo, m.project_id, p.name AS project_name, p.slug AS project_slug
             FROM repo_project_map m LEFT JOIN projects p ON p.id = m.project_id
             WHERE m.repo = ANY($1::text[]) ORDER BY m.repo`,
            [repos],
          )
        : Promise.resolve([] as Row[]);
    })(),
  ]);
  const projectRow = projectRows[0] as Row | undefined;
  const allComments = ticket.comments ?? [];
  const commentBodyCap = query.comments === "all" ? 1000 : 2000;
  const comments = allComments.slice(-query.commentLimit).map((comment) => ({
    ...comment,
    body: excerpt(comment.body, commentBodyCap) ?? "",
    truncated: comment.body.length > commentBodyCap,
  }));

  const state = {
    key: ticket.key,
    status: ticket.status,
    agent: ticket.agent,
    blocked: ticket.blocked,
    openBlockers: openBlockers.map((ref) => ({ key: ref.key, agent: ref.agent })),
    openPulls: pulls
      .filter((pull) => pull.open)
      .map((pull) => ({ key: pull.key, ci: pull.ci, draft: pull.draft })),
    hasComments: allComments.length > 0,
  };
  const extra = (extraRows[0] ?? {}) as Row;

  const result: Record<string, unknown> = {
    key: ticket.key,
    lastSyncAt: text((syncRows[0] as Row | undefined)?.updated_at),
    ticket: {
      ...ticket,
      body: excerpt(ticket.body, 12_000) ?? "",
      bodyTruncated: ticket.body.length > 12_000,
      comments: undefined,
      blockedBy,
      blocks: ticket.blocks.map(openRef),
      related: ticket.related.map(openRef),
      children: ticket.children.map(openRef),
      parent: ticket.parent ? openRef(ticket.parent) : null,
      duplicateOf: ticket.duplicateOf ? openRef(ticket.duplicateOf) : null,
      duplicates: ticket.duplicates.map(openRef),
      milestone: text(extra.milestone_id)
        ? {
            id: String(extra.milestone_id),
            name: text(extra.milestone_name),
            targetDate: day(extra.milestone_target_date),
          }
        : null,
    },
    comments,
    commentsTotal: allComments.length,
    commentsTruncated: allComments.length > comments.length,
    relations: {
      blockedBy,
      blocks: ticket.blocks.map(openRef),
      parent: ticket.parent ? openRef(ticket.parent) : null,
      children: ticket.children.map(openRef),
      related: ticket.related.map(openRef),
      duplicateOf: ticket.duplicateOf ? openRef(ticket.duplicateOf) : null,
      duplicates: ticket.duplicates.map(openRef),
    },
    blockerChain: {
      summary: openBlockers.length === 0
        ? "No open blockers."
        : `${openBlockers.length} open direct ${openBlockers.length === 1 ? "blocker" : "blockers"}, ` +
          `${chainNodes.length} in the full chain${chainTruncated ? " (truncated)" : ""}.`,
      direct: openBlockers,
      chain: chainNodes,
      truncated: chainTruncated,
    },
    links: ticket.links,
    pulls,
    repoMap: (repoRows as Row[]).map((row) => ({
      repo: text(row.repo),
      projectId: text(row.project_id),
      projectName: text(row.project_name),
      projectSlug: text(row.project_slug),
    })),
    project: projectRow
      ? {
          id: String(projectRow.id),
          name: text(projectRow.name),
          slug: text(projectRow.slug),
          description: excerpt(text(projectRow.description), 1000),
          state: text(projectRow.state),
          progress: nullableNum(projectRow.progress),
          startDate: day(projectRow.start_date),
          targetDate: day(projectRow.target_date),
          archivedAt: text(projectRow.archived_at),
          updatedAt: text(projectRow.updated_at),
          url: text(projectRow.url),
        }
      : ticket.project,
    activity: (activityRows as Row[]).map((row) => ({
      id: String(row.id),
      type: text(row.event_type) ?? "updated",
      actorAgent: text(row.actor_name),
      source: text(row.source),
      occurredAt: text(row.occurred_at),
      payload: activityPayload(row.payload),
    })),
    blockedReason: blockedReason(state),
    suggestedNextAction: suggestedNextAction(state),
  };

  // Hard bound: shrink the bulky parts until the bundle fits <100 KB.
  const size = () => JSON.stringify(result).length;
  if (size() > 95_000) {
    result.comments = (result.comments as typeof comments).map((comment) => ({
      ...comment,
      body: excerpt(comment.body, 500) ?? "",
      truncated: true,
    }));
  }
  if (size() > 95_000) {
    const inner = result.ticket as Row;
    inner.body = excerpt(String(inner.body ?? ""), 4000) ?? "";
    inner.bodyTruncated = true;
    result.activity = (result.activity as Row[]).map((entry) => ({ ...entry, payload: {} }));
  }
  while (size() > 95_000 && (result.comments as unknown[]).length > 1) {
    const list = result.comments as unknown[];
    result.comments = list.slice(Math.ceil(list.length / 2));
    result.commentsTruncated = true;
  }
  return result;
}

import { draftColumn } from "./draft.ts";
/**
 * Your desk / Needs Humza aggregation (PRJ-615, PRJ-616).
 *
 * One public read, `GET /api/desk?agent=humza`, grouping everything that
 * needs a person: owner/decision tickets, PRs by review bucket, blocked
 * work waiting on them, a unified inbox (unread pings, board posts aimed
 * at or mentioning them, ticket comments mentioning them, recent DMs and
 * owner tickets), CI failures and stale/recent agent work. Compact items
 * only; detail stays on the linked ticket/PR/page.
 */
import {
  buildDecisionCards,
  canonicalAgentKey,
  compareDecisionItems,
  pullBucket,
  type DecisionCardInput,
  type DeskCardTicket,
} from "@pm/core";
import { deskUpdates } from "./desk-actions.ts";
import type { Sql } from "./db.ts";
import { nullableNum, num, text } from "./db.ts";
import { enrichWithTicketContext, ticketContextCards, type TicketContextCard } from "./inbox.ts";
import { approvalQueue } from "./content-approvals.ts";

type Row = Record<string, unknown>;

const OPEN = `i.deleted_at IS NULL AND i.archived_at IS NULL
  AND coalesce(i.state_type, '') NOT IN ('completed', 'canceled')
  AND coalesce(i.kind, 'issue') <> 'pull_request'`;

const ISSUE_COLS = `i.id, i.identifier, i.display_id, i.source_kind, i.title, i.state_name, i.state_type,
  i.priority, i.agent_key, i.project_id, p.name AS project_name, i.created_at, i.updated_at,
  i.completed_at, i.due_date, i.blocked, i.url, i.labels`;

/** Legacy board posts named the ticket only in links/title/body. */
function boardTicketRef(row: Row): string | null {
  const explicit = text(row.ticket);
  if (explicit) return explicit;
  const links = Array.isArray(row.links) ? row.links.filter((link): link is string => typeof link === "string") : [];
  const fromLinks = links.find((link) => /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(link) || /^(linear|projects):/.test(link));
  if (fromLinks) return fromLinks;
  const haystack = `${text(row.title) ?? ""} ${text(row.body) ?? ""}`;
  return haystack.match(/\b(?:linear:|projects:)?[A-Z][A-Z0-9]*-\d+\b/)?.[0] ?? null;
}

function labelNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "string" ? entry : entry && typeof entry === "object" ? text((entry as Row).name) : null))
    .filter((name): name is string => Boolean(name));
}

function issueItem(row: Row) {
  const identifier = text(row.identifier);
  const displayId = text(row.display_id);
  return {
    id: String(row.id),
    identifier,
    displayId,
    sourceKind: text(row.source_kind) ?? "linear",
    title: text(row.title),
    stateName: text(row.state_name),
    stateType: text(row.state_type),
    priority: nullableNum(row.priority),
    agentKey: canonicalAgentKey(text(row.agent_key)),
    projectId: text(row.project_id),
    projectName: text(row.project_name),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    completedAt: text(row.completed_at),
    dueDate: text(row.due_date),
    blocked: row.blocked === true,
    url: text(row.url),
    labels: labelNames(row.labels),
    href: `/issues/${encodeURIComponent(displayId ?? identifier ?? String(row.id))}`,
  };
}

function excerpt(value: string | null, max = 280): string | null {
  if (!value) return null;
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export async function desk(sql: Sql, agent: string) {
  const mention = `%@${agent}%`;
  const audience = JSON.stringify([agent]);
  const ownerLabels = agent === "humza";
  const [
    syncRows,
    decisionRows,
    decisionCount,
    pullRows,
    ciRows,
    waitingRows,
    yourBlockedRows,
    blockedCount,
    pingRows,
    boardRows,
    commentRows,
    dialogRows,
    staleRows,
    recentRows,
  ] = await Promise.all([
    sql`SELECT updated_at FROM sync_state WHERE id = 1`,
    sql`SELECT ${sql.unsafe(ISSUE_COLS)} FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE ${sql.unsafe(OPEN)}
        AND (lower(coalesce(i.agent_key, '')) = ${agent}
          OR (${ownerLabels} AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(i.labels) = 'array' THEN i.labels ELSE '[]'::jsonb END
            ) AS label
            WHERE lower(coalesce(label->>'name', trim(both '"' FROM label::text)))
              IN ('owner', 'decision', 'needs-humza', 'needs humza')
          )))
      ORDER BY i.created_at ASC NULLS LAST LIMIT 100`,
    sql`SELECT count(*)::int AS count FROM issues i
      WHERE ${sql.unsafe(OPEN)}
        AND (lower(coalesce(i.agent_key, '')) = ${agent}
          OR (${ownerLabels} AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(
              CASE WHEN jsonb_typeof(i.labels) = 'array' THEN i.labels ELSE '[]'::jsonb END
            ) AS label
            WHERE lower(coalesce(label->>'name', trim(both '"' FROM label::text)))
              IN ('owner', 'decision', 'needs-humza', 'needs humza')
          )))`,
    sql`SELECT i.id, i.identifier, i.display_id, i.title, ${sql.unsafe(draftColumn("i"))} AS draft, i.ci_status, i.review_state,
        i.agent_key, i.scope_key AS repo, i.url, i.created_at, i.updated_at, p.name AS project_name,
        lt.identifier AS ticket_identifier, lt.display_id AS ticket_display_id, lt.title AS ticket_title
      FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      LEFT JOIN LATERAL (
        SELECT o.identifier, o.display_id, o.title
        FROM ticket_links l
        JOIN issues o ON o.id = CASE WHEN l.from_ticket = i.id THEN l.to_ticket ELSE l.from_ticket END
        WHERE l.suppressed = false AND (l.from_ticket = i.id OR l.to_ticket = i.id)
          AND o.id <> i.id AND coalesce(o.kind, 'issue') <> 'pull_request'
        ORDER BY l.created_at DESC LIMIT 1
      ) lt ON true
      WHERE coalesce(i.kind, 'issue') = 'pull_request' AND i.deleted_at IS NULL
        AND i.merged_at IS NULL AND coalesce(i.state_type, '') <> 'canceled'
      ORDER BY i.created_at ASC NULLS LAST LIMIT 200`,
    sql`SELECT DISTINCT ON (repo) repo, conclusion, recorded_at FROM repo_ci_checks
      ORDER BY repo, recorded_at DESC`,
    sql`SELECT DISTINCT ${sql.unsafe(ISSUE_COLS)} FROM issues i
      LEFT JOIN projects p ON p.id = i.project_id
      JOIN issue_relations r ON lower(r.type) = 'blocks' AND r.related_issue_id IS NOT NULL
        AND i.id = CASE WHEN r.direction = 'incoming' THEN r.issue_id ELSE r.related_issue_id END
      JOIN issues blocker
        ON blocker.id = CASE WHEN r.direction = 'incoming' THEN r.related_issue_id ELSE r.issue_id END
      WHERE ${sql.unsafe(OPEN)} AND i.blocked
        AND lower(coalesce(blocker.agent_key, '')) = ${agent}
        AND coalesce(blocker.state_type, '') NOT IN ('completed', 'canceled')
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 25`,
    sql`SELECT ${sql.unsafe(ISSUE_COLS)} FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE ${sql.unsafe(OPEN)} AND i.blocked AND lower(coalesce(i.agent_key, '')) = ${agent}
      ORDER BY i.updated_at DESC NULLS LAST LIMIT 25`,
    sql`SELECT count(*)::int AS count FROM issues i WHERE ${sql.unsafe(OPEN)} AND i.blocked`,
    sql`SELECT id, sender, kind, priority, message, ticket, created_at, read_at,
        auto_source, snoozed_until, archived_at, starred_at, pinned_at, context
      FROM agent_pings
      WHERE recipient = ${agent} AND record = 'ping' AND read_at IS NULL AND expires_at > now()
        AND archived_at IS NULL AND (snoozed_until IS NULL OR snoozed_until <= now())
      ORDER BY (pinned_at IS NULL) ASC, (starred_at IS NULL) ASC,
        CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END ASC,
        created_at DESC LIMIT 50`,
    sql`SELECT p.id, p.author, p.kind, p.title, p.body, p.links, p.audience_all, p.audience, p.created_at,
        p.ticket, p.parent_id, r.snoozed_until, r.archived_at, r.starred_at, r.pinned_at
      FROM agent_board_posts p
      LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${agent}
      WHERE (p.expires_at IS NULL OR p.expires_at > now()) AND r.read_at IS NULL
        AND r.archived_at IS NULL AND (r.snoozed_until IS NULL OR r.snoozed_until <= now())
        AND p.author <> ${agent}
        AND (p.audience @> ${audience}::jsonb OR p.title ILIKE ${mention} OR p.body ILIKE ${mention})
      ORDER BY (r.pinned_at IS NULL) ASC, (r.starred_at IS NULL) ASC, p.created_at DESC LIMIT 50`,
    sql`SELECT c.id, c.body, c.user_name, c.author_agent, c.created_at,
        i.id AS issue_id, i.identifier, i.display_id, i.source_kind, i.title AS issue_title,
        pr.name AS project_name
      FROM comments c
      JOIN issues i ON i.id = c.issue_id
      LEFT JOIN projects pr ON pr.id = i.project_id
      WHERE c.deleted_at IS NULL AND c.body ILIKE ${mention}
        AND coalesce(c.author_agent, '') <> ${agent}
        AND c.created_at > now() - interval '30 days'
      ORDER BY c.created_at DESC LIMIT 50`,
    sql`SELECT id, sender, channel, message, ticket, created_at, read_at
      FROM agent_pings
      WHERE recipient = ${agent} AND record = 'log'
      ORDER BY created_at DESC LIMIT 20`,
    sql`SELECT ${sql.unsafe(ISSUE_COLS)} FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE ${sql.unsafe(OPEN)} AND i.state_type = 'started'
        AND coalesce(i.updated_at, i.started_at, i.created_at) < now() - interval '7 days'
      ORDER BY coalesce(i.updated_at, i.started_at, i.created_at) ASC LIMIT 20`,
    sql`SELECT ${sql.unsafe(ISSUE_COLS)} FROM issues i LEFT JOIN projects p ON p.id = i.project_id
      WHERE i.deleted_at IS NULL AND i.state_type = 'completed'
        AND coalesce(i.kind, 'issue') <> 'pull_request'
        AND i.completed_at > now() - interval '7 days'
      ORDER BY i.completed_at DESC LIMIT 20`,
  ]);

  const needsDecision = decisionRows.map(issueItem).sort(compareDecisionItems).slice(0, 25);
  const pulls = pullRows.map((row) => {
    const draft = typeof row.draft === "boolean" ? row.draft : null;
    const ciStatus = text(row.ci_status);
    const ticketRef = text(row.ticket_display_id) ?? text(row.ticket_identifier);
    return {
      id: String(row.id),
      identifier: text(row.identifier),
      title: text(row.title),
      repo: text(row.repo),
      url: text(row.url),
      href: text(row.url) ?? "/pulls",
      draft,
      ciStatus,
      reviewState: text(row.review_state),
      bucket: pullBucket({ draft, ciStatus }),
      agentKey: canonicalAgentKey(text(row.agent_key)),
      projectName: text(row.project_name),
      createdAt: text(row.created_at),
      updatedAt: text(row.updated_at),
      ticket: ticketRef ? { ref: ticketRef, title: text(row.ticket_title), href: `/issues/${encodeURIComponent(ticketRef)}` } : null,
    };
  });
  const review = {
    ready: pulls.filter((pull) => pull.bucket === "ready"),
    failing: pulls.filter((pull) => pull.bucket === "failing"),
    draft: pulls.filter((pull) => pull.bucket === "draft"),
    pending: pulls.filter((pull) => pull.bucket === "pending"),
  };
  const ciFailing = ciRows
    .filter((row) => !["success", "passed", "pending", "queued", "in_progress", "neutral", "skipped"].includes(text(row.conclusion) ?? ""))
    .map((row) => ({
      repo: text(row.repo) ?? "",
      conclusion: text(row.conclusion) ?? "unknown",
      recordedAt: text(row.recorded_at),
      href: "/ci",
    }));

  const pings = await enrichWithTicketContext(
    sql,
    pingRows.map((row) => ({
      id: String(row.id),
      from: text(row.sender),
      kind: text(row.kind) ?? "heads-up",
      priority: text(row.priority),
      message: excerpt(text(row.message), 1000),
      ticket: text(row.ticket),
      autoSource: text(row.auto_source),
      starred: text(row.starred_at) != null,
      pinned: text(row.pinned_at) != null,
      context: row.context && typeof row.context === "object" ? (row.context as Record<string, unknown>) : null,
      createdAt: text(row.created_at),
    })),
  );
  const board = await enrichWithTicketContext(
    sql,
    boardRows.map((row) => ({
      id: String(row.id),
      author: text(row.author),
      kind: text(row.kind) ?? "update",
      title: text(row.title),
      body: excerpt(text(row.body)),
      links: Array.isArray(row.links) ? row.links.filter((link): link is string => typeof link === "string") : [],
      ticket: boardTicketRef(row),
      parentId: text(row.parent_id),
      starred: text(row.starred_at) != null,
      pinned: text(row.pinned_at) != null,
      targeted: Array.isArray(row.audience) && row.audience.includes(agent),
      createdAt: text(row.created_at),
      href: "/board",
    })),
  );
  const mentions = commentRows.map((row) => {
    const ref = text(row.display_id) ?? text(row.identifier) ?? String(row.issue_id);
    return {
      id: String(row.id),
      from: text(row.author_agent) ?? text(row.user_name),
      body: excerpt(text(row.body)),
      createdAt: text(row.created_at),
      ticketRef: ref,
      ticketTitle: text(row.issue_title),
      projectName: text(row.project_name),
      sourceKind: text(row.source_kind) ?? "linear",
      href: `/issues/${encodeURIComponent(ref)}`,
    };
  });
  const dialog = dialogRows.map((row) => ({
    id: String(row.id),
    from: text(row.sender),
    channel: text(row.channel),
    message: excerpt(text(row.message), 500),
    ticket: text(row.ticket),
    createdAt: text(row.created_at),
    unread: row.read_at == null,
  }));

  // Unified Needs-<agent> queue (PRJ-616): one list, channel-tagged, newest
  // first. Owner tickets sort by their last update and stay until done.
  const inbox = [
    ...pings.map((ping) => ({
      id: `ping:${ping.id}`,
      channel: "ping" as const,
      title: ping.summary ?? `${ping.kind ?? "Ping"} from ${ping.from ?? "an agent"}`,
      body: ping.action ? `${ping.message ?? ""} ${ping.action}`.trim() : ping.message,
      kind: ping.kind ?? null,
      summary: ping.summary ?? null,
      action: ping.action ?? null,
      context: ping.context ?? null,
      priority: ping.priority,
      starred: ping.starred,
      pinned: ping.pinned,
      from: ping.from,
      createdAt: ping.createdAt,
      unread: true,
      ticketRef: ping.ticket,
      projectName: null as string | null,
      href: ping.ticket && !/^https?:\/\//i.test(ping.ticket) ? `/issues/${encodeURIComponent(ping.ticket)}` : "/pings",
      pingId: ping.id,
      boardId: null as string | null,
    })),
    ...board.map((post) => ({
      id: `board:${post.id}`,
      channel: "board" as const,
      title: post.title ?? "Board post",
      body: post.body,
      kind: post.kind ?? null,
      summary: post.summary ?? null,
      action: post.action ?? null,
      context: post.context ?? null,
      priority: null as string | null,
      starred: post.starred,
      pinned: post.pinned,
      from: post.author,
      createdAt: post.createdAt,
      unread: true,
      ticketRef: post.links.map((link) => link.match(/PRJ-\d+/i)?.[0]?.toUpperCase()).find(Boolean) ?? null,
      projectName: null as string | null,
      href: "/board",
      pingId: null as string | null,
      boardId: post.id,
    })),
    ...mentions.map((mentionItem) => ({
      id: `comment:${mentionItem.id}`,
      channel: "comment" as const,
      title: `Mentioned on ${mentionItem.ticketRef}${mentionItem.ticketTitle ? `: ${mentionItem.ticketTitle}` : ""}`,
      body: mentionItem.body,
      from: mentionItem.from,
      createdAt: mentionItem.createdAt,
      unread: true,
      ticketRef: mentionItem.ticketRef,
      projectName: mentionItem.projectName,
      href: mentionItem.href,
      kind: null as string | null,
      summary: null as string | null,
      action: null as string | null,
      context: null as Record<string, unknown> | null,
      priority: null as string | null,
      starred: false,
      pinned: false,
      pingId: null as string | null,
      boardId: null as string | null,
    })),
    ...dialog.map((message) => ({
      id: `dialog:${message.id}`,
      channel: "dialog" as const,
      title: `DM from ${message.from ?? "an agent"}${message.channel ? ` (${message.channel})` : ""}`,
      body: message.message,
      from: message.from,
      createdAt: message.createdAt,
      unread: message.unread,
      ticketRef: message.ticket,
      projectName: null as string | null,
      href: "/dialog",
      kind: null as string | null,
      summary: null as string | null,
      action: null as string | null,
      context: null as Record<string, unknown> | null,
      priority: null as string | null,
      starred: false,
      pinned: false,
      pingId: null as string | null,
      boardId: null as string | null,
    })),
    ...needsDecision.map((issue) => ({
      id: `ticket:${issue.id}`,
      channel: "ticket" as const,
      title: `${issue.displayId ?? issue.identifier ?? "Ticket"}: ${issue.title ?? "Untitled"}`,
      body: issue.stateName ? `Awaiting you · ${issue.stateName}` : "Awaiting you",
      from: issue.agentKey,
      createdAt: issue.updatedAt ?? issue.createdAt,
      unread: false,
      ticketRef: issue.displayId ?? issue.identifier,
      projectName: issue.projectName,
      href: issue.href,
      kind: null as string | null,
      summary: null as string | null,
      action: null as string | null,
      context: null as Record<string, unknown> | null,
      priority: null as string | null,
      starred: false,
      pinned: false,
      pingId: null as string | null,
      boardId: null as string | null,
    })),
  ].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      Number(b.starred) - Number(a.starred) ||
      Number(b.unread) - Number(a.unread) ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  );

  const waitingOnYou = waitingRows.map(issueItem);
  const yourBlocked = yourBlockedRows.map(issueItem);
  const stale = staleRows.map(issueItem);
  const recentlyCompleted = recentRows.map(issueItem);

  // ---- Human-first decision cards + grouped updates (PRJ-983) -------------
  // One card per thing needing a person, deduped by ticket, full context
  // inline and one-tap actions ready to POST to /api/desk/actions.
  const cardTicket = (card: TicketContextCard | undefined): DeskCardTicket | null =>
    card
      ? {
          ref: card.key,
          title: card.title,
          status: card.status.name,
          agent: card.agent,
          projectName: card.project.name,
          blocked: card.blocked,
          blockedBy: card.blockedBy.map((ref) => ({ key: ref.key, title: ref.title, agent: ref.agent })),
          blocks: card.blocks.map((ref) => ({ key: ref.key, title: ref.title, agent: ref.agent })),
          pullRequests: card.pullRequests.map((pr) => ({
            key: pr.key,
            title: pr.title,
            url: pr.url,
            ciStatus: pr.ciStatus,
          })),
          href: card.href,
        }
      : null;
  const contextCards = await ticketContextCards(sql, [
    ...needsDecision.map((issue) => issue.displayId ?? issue.identifier),
    ...waitingOnYou.map((issue) => issue.displayId ?? issue.identifier),
    ...inbox.map((item) => item.ticketRef),
  ]);
  const cardFor = (ref: string | null | undefined) =>
    ref ? (contextCards.get(ref) ?? contextCards.get(ref.replace(/^(linear|projects|github):/, ""))) : undefined;

  const cardInputs: DecisionCardInput[] = [];
  for (const issue of needsDecision) {
    const ref = issue.displayId ?? issue.identifier;
    const card = cardFor(ref);
    cardInputs.push({
      id: `ticket:${issue.id}`,
      kind: issue.blocked ? "blocked" : "decision",
      title: `${ref ?? "Ticket"}: ${issue.title ?? "Untitled"}`,
      summary: card
        ? `${card.key}${card.title ? ` “${card.title}”` : ""}${card.status.name ? ` (${card.status.name}${card.project.name ? ` · ${card.project.name}` : ""})` : ""} is waiting on you.`
        : null,
      why: issue.agentKey === agent ? "Assigned to you" : "Labelled owner/decision — needs your call",
      from: issue.agentKey,
      projectName: issue.projectName,
      priority: issue.priority,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      dueDate: issue.dueDate,
      href: issue.href,
      ticket: cardTicket(card),
      target: { channel: "ticket", ticketRef: ref, pingId: null, boardId: null },
    });
  }
  for (const item of inbox) {
    if (!item.unread || item.channel === "ticket") continue;
    const card = cardFor(item.ticketRef);
    const kind: DecisionCardInput["kind"] =
      item.kind === "blocked"
        ? "blocked"
        : item.kind === "review-request"
          ? "review"
          : item.channel === "comment"
            ? "mention"
            : item.kind === "question" || item.kind === "needs-help"
              ? "decision"
              : "message";
    cardInputs.push({
      id: item.id,
      kind,
      title: item.title,
      summary: item.summary ?? item.body,
      why:
        item.action ??
        (item.channel === "ping"
          ? `${item.from ?? "An agent"} pinged you`
          : item.channel === "board"
            ? "Board post aimed at you"
            : item.channel === "comment"
              ? "You were mentioned"
              : "Direct message"),
      from: item.from,
      projectName: item.projectName,
      priority: item.priority,
      createdAt: item.createdAt,
      updatedAt: item.createdAt,
      dueDate: null,
      href: item.href,
      ticket:
        cardTicket(card) ??
        (item.context && typeof item.context === "object" && "key" in item.context ? cardTicket(item.context as TicketContextCard) : null),
      target: {
        channel: item.channel,
        ticketRef: item.ticketRef,
        pingId: item.pingId,
        boardId: item.boardId,
      },
    });
  }
  for (const issue of waitingOnYou) {
    const ref = issue.displayId ?? issue.identifier;
    const card = cardFor(ref);
    cardInputs.push({
      id: `blocked:${issue.id}`,
      kind: "blocked",
      title: `${ref ?? "Ticket"}: ${issue.title ?? "Untitled"}`,
      summary: card?.blocks.length
        ? `${card.key} is blocking ${card.blocks
            .slice(0, 3)
            .map((blocked) => blocked.key)
            .join(", ")}${card.blocks.length > 3 ? ` +${card.blocks.length - 3} more` : ""}.`
        : null,
      why: "Open work is blocked waiting on this",
      from: issue.agentKey,
      projectName: issue.projectName,
      priority: issue.priority,
      createdAt: issue.createdAt,
      updatedAt: issue.updatedAt,
      dueDate: issue.dueDate,
      href: issue.href,
      ticket: cardTicket(card),
      target: { channel: "ticket", ticketRef: ref, pingId: null, boardId: null },
    });
  }
  for (const pull of review.ready.slice(0, 10)) {
    if (!pull.ticket) continue;
    cardInputs.push({
      id: `pull:${pull.id}`,
      kind: "review",
      title: `${pull.identifier ?? "PR"}: ${pull.title ?? "Pull request"}`,
      summary: `CI is green and ${pull.ticket.ref}${pull.ticket.title ? ` “${pull.ticket.title}”` : ""} is ready for your review.`,
      why: "Ready-to-review pull request",
      from: pull.agentKey,
      projectName: pull.projectName,
      priority: null,
      createdAt: pull.createdAt,
      updatedAt: pull.updatedAt,
      dueDate: null,
      href: pull.href,
      ticket: cardTicket(cardFor(pull.ticket.ref)),
      target: { channel: "ticket", ticketRef: pull.ticket.ref, pingId: null, boardId: null },
    });
  }
  const decisionCards = buildDecisionCards(cardInputs).slice(0, 50);
  const updates = await deskUpdates(sql, {
    agent,
    days: 7,
    limit: 30,
    groupBy: "day",
    scope: "workspace",
    tz: "Europe/London",
  }).catch(() => null);

  return {
    agent,
    generatedAt: new Date().toISOString(),
    lastSyncAt: text(syncRows[0]?.updated_at),
    counts: {
      needsDecision: num(decisionCount[0]?.count),
      decisionCards: decisionCards.length,
      reviewOpen: pulls.length,
      reviewReady: review.ready.length,
      reviewFailing: review.failing.length,
      reviewDraft: review.draft.length,
      blocked: num(blockedCount[0]?.count),
      blockedWaitingOnYou: waitingOnYou.length,
      unreadPings: pings.length,
      unreadBoard: board.length,
      mentions: mentions.length,
      inbox: inbox.filter((item) => item.unread).length,
      ciRepos: ciRows.length,
      ciFailingRepos: ciFailing.length,
      watchingStale: stale.length,
      recentlyCompleted: recentlyCompleted.length,
    },
    needsDecision,
    decisionCards,
    updates,
    review,
    ci: { failing: ciFailing.slice(0, 25), totalRepos: ciRows.length },
    blocked: { waitingOnYou, yours: yourBlocked },
    inbox,
    watching: { stale, recentlyCompleted },
    // Content waiting for a person's approval (PRJ-1840). Only people approve, so only Humza's desk shows it.
    content: { waiting: ownerLabels ? await contentWaiting(sql) : [] },
  };
}

async function contentWaiting(sql: Sql) {
  try {
    return (await approvalQueue(sql)).items.map((item) => ({
      id: item.id, title: item.title, typeLabel: item.typeLabel, missing: item.missing, ready: item.ready, ipFlags: item.ipFlags,
      waitingSince: item.waitingSince, href: `/content/${item.id}`,
    }));
  } catch {
    // My Desk never fails because one card's source does.
    return [];
  }
}

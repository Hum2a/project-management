/**
 * My Desk one-tap actions + undo + quick submit + grouped updates
 * (PRJ-983). Execution layer over the existing writers (tickets,
 * comments, pings, dialog, board, inbox state) — no new tables, no
 * migration. Decision routing is core's planDecisionReply, so approve/
 * reject can never message the acting identity (PRJ-704 matrix); the
 * sender is looked up server-side from the ping/board/ticket row, never
 * trusted from the request body.
 */
import {
  cardApproveAction,
  classifyTicketRef,
  deskActionMessage,
  groupDeskUpdates,
  makeDeskUndo,
  parseTicketCreate,
  parseTicketPatch,
  planDecisionReply,
  planUnblock,
  selectApproveAllCards,
  type AgentAuth,
  type DecisionCard,
  type DeskActionRequest,
  type DeskApproveAllRequest,
  type DeskUndo,
  type DeskUndoStep,
  type DeskUpdatesQuery,
  type QuickSubmit,
} from "@pm/core";
import { createBoardPost, getBoardPost } from "./board.ts";
import { listChanges } from "./changes.ts";
import type { Sql } from "./db.ts";
import { text } from "./db.ts";
import { createDialog } from "./dialog.ts";
import { applyBoardState, applyPingState } from "./inbox.ts";
import { createPings, PingError } from "./pings.ts";
import {
  TicketError,
  addIssueComment,
  addTicketComment,
  createTicket,
  deleteTicket,
  getTicket,
  patchTicket,
  restoreTicket,
  setManualBlocked,
} from "./tickets.ts";

export class DeskActionError extends Error {
  status: number;
  undo: DeskUndo | null;
  constructor(status: number, message: string, undo: DeskUndo | null = null) {
    super(message);
    this.status = status;
    this.undo = undo;
  }
}

interface TargetContext {
  from: string | null;
  ticketRef: string | null;
  ping: { id: string; read: boolean; archived: boolean } | null;
  board: { id: string; read: boolean; archived: boolean } | null;
}

async function loadTarget(sql: Sql, actor: string, request: DeskActionRequest): Promise<TargetContext> {
  const context: TargetContext = {
    from: null,
    ticketRef: request.target.ticketRef,
    ping: null,
    board: null,
  };
  if (request.target.pingId) {
    const rows = await sql`SELECT id, sender, recipient, ticket, read_at, archived_at
      FROM agent_pings WHERE id = ${request.target.pingId} AND record = 'ping' LIMIT 1`;
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new DeskActionError(404, "ping not found");
    if (text(row.recipient) !== actor && actor !== "humza") {
      throw new DeskActionError(403, "that ping is not in your inbox");
    }
    context.from = text(row.sender);
    context.ticketRef ??= text(row.ticket);
    context.ping = {
      id: String(row.id),
      read: row.read_at != null,
      archived: row.archived_at != null,
    };
  }
  if (request.target.boardId) {
    const rows = await sql`SELECT p.id, p.author, p.ticket, r.read_at, r.archived_at
      FROM agent_board_posts p
      LEFT JOIN agent_board_reads r ON r.post_id = p.id AND r.agent = ${actor}
      WHERE p.id = ${request.target.boardId} LIMIT 1`;
    const row = rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new DeskActionError(404, "board post not found");
    context.from ??= text(row.author);
    context.ticketRef ??= text(row.ticket);
    context.board = {
      id: String(row.id),
      read: row.read_at != null,
      archived: row.archived_at != null,
    };
  }
  if (context.ticketRef && !context.from) {
    const classified = classifyTicketRef(context.ticketRef);
    const variants = [...new Set([context.ticketRef, classified.issueId, classified.key].filter(Boolean))] as string[];
    const rows = await sql.query(
      `SELECT agent_key FROM issues
       WHERE deleted_at IS NULL AND (id = ANY($1::text[]) OR identifier = ANY($1::text[]) OR display_id = ANY($1::text[]))
       LIMIT 1`,
      [variants],
    );
    context.from = text((rows[0] as Record<string, unknown> | undefined)?.agent_key);
  }
  return context;
}

// Labels that put a ticket in Humza's desk queue (see desk.ts decisionRows).
const DECISION_LABELS = new Set(["owner", "decision", "needs-humza", "needs humza"]);

/**
 * Approve / reject answers the decision, so the ticket must leave the queue:
 * drop the owner/decision labels (assignee and status are left alone).
 * Without this the card is rebuilt from the label on the next refresh and
 * the tap looks like it did nothing. Only Humza's queue is label-driven.
 */
async function clearDecisionLabels(
  sql: Sql,
  actor: string,
  classified: ReturnType<typeof classifyTicketRef>,
  nativeNumber: number | null,
  auth: AgentAuth,
  steps: DeskUndoStep[],
): Promise<void> {
  if (actor !== "humza" || !classified.key) return;
  const keep = (names: string[]) => names.filter((name) => !DECISION_LABELS.has(name.trim().toLowerCase()));
  if (nativeNumber != null) {
    const current = await getTicket(sql, nativeNumber);
    if (!current) return;
    const kept = keep(current.labels);
    if (kept.length === current.labels.length) return;
    const parsed = parseTicketPatch({ labels: kept }, actor);
    if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
    await patchTicket(sql, nativeNumber, parsed.value, auth, current.updatedAt);
    steps.push({ kind: "ticket-labels", key: classified.key, from: current.labels, to: kept });
    return;
  }
  if (classified.kind === "linked" && classified.issueId) {
    const names = await linkedLabelNames(sql, classified.issueId);
    if (!names) return;
    const kept = keep(names);
    if (kept.length === names.length) return;
    await setLinkedLabels(sql, classified.issueId, names, kept);
    steps.push({ kind: "ticket-labels", key: classified.key, from: names, to: kept });
  }
}

async function linkedLabelNames(sql: Sql, issueId: string): Promise<string[] | null> {
  const rows = await sql.query(`SELECT labels FROM issues WHERE id = $1 AND deleted_at IS NULL LIMIT 1`, [issueId]);
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const raw = Array.isArray(row.labels) ? row.labels : [];
  return raw
    .map((label) => (typeof label === "string" ? label : text((label as Record<string, unknown> | null)?.name)))
    .filter((name): name is string => typeof name === "string" && name.length > 0);
}

/** Remove names in `from` but not in `to`; re-add names in `to` missing now (undo). */
async function setLinkedLabels(sql: Sql, issueId: string, from: string[], to: string[]): Promise<void> {
  const drop = from.filter((name) => !to.includes(name)).map((name) => name.toLowerCase());
  const add = to.filter((name) => !from.includes(name));
  await sql.query(
    `UPDATE issues SET labels = coalesce((
         SELECT jsonb_agg(label) FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(labels) = 'array' THEN labels ELSE '[]'::jsonb END
         ) AS label
         WHERE lower(coalesce(label->>'name', trim(both '"' FROM label::text))) <> ALL($2::text[])
       ), '[]'::jsonb) || $3::jsonb
     WHERE id = $1`,
    [issueId, drop, JSON.stringify(add.map((name) => ({ name })))],
  );
}

async function markInbox(sql: Sql, actor: string, context: TargetContext, mode: "read" | "archive", steps: DeskUndoStep[]): Promise<void> {
  if (context.ping) {
    steps.push({
      kind: "inbox-state",
      channel: "ping",
      id: context.ping.id,
      read: context.ping.read,
      archived: context.ping.archived,
    });
    await applyPingState(sql, {
      agent: actor,
      action: mode,
      all: false,
      ids: [context.ping.id],
      snoozedUntil: null,
    });
  }
  if (context.board) {
    steps.push({
      kind: "inbox-state",
      channel: "board",
      id: context.board.id,
      read: context.board.read,
      archived: context.board.archived,
    });
    await applyBoardState(sql, {
      agent: actor,
      action: mode,
      all: false,
      ids: [context.board.id],
      snoozedUntil: null,
    });
  }
}

export interface DeskActionResult {
  ok: true;
  action: string;
  message: string;
  /** How the decision was recorded/sent (native-comment, ping-reply, …). */
  route: string;
  recordedOnly: boolean;
  ticket: unknown;
  undo: DeskUndo;
}

export async function runDeskAction(sql: Sql, request: DeskActionRequest, auth: AgentAuth): Promise<DeskActionResult> {
  const actor = auth.agent;
  const context = await loadTarget(sql, actor, request);
  const classified = classifyTicketRef(context.ticketRef);
  const steps: DeskUndoStep[] = [];
  const message = deskActionMessage(request.action, request.note);
  let route = "mark-read-only";
  let recordedOnly = false;
  let ticket: unknown = null;
  let headline = "";

  const nativeNumber = classified.kind === "native" && classified.key ? Number(classified.key.slice(4)) : null;

  try {
    if (request.action === "done" || request.action === "submit") {
      const status = request.action === "done" ? "done" : "in_review";
      if (nativeNumber != null && classified.key) {
        const current = await getTicket(sql, nativeNumber);
        if (!current) throw new DeskActionError(404, "ticket not found");
        if (current.status !== status) {
          const parsed = parseTicketPatch({ status }, actor);
          if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
          ticket = await patchTicket(sql, nativeNumber, parsed.value, auth, current.updatedAt);
          steps.push({ kind: "ticket-status", key: classified.key, from: current.status, to: status });
        } else {
          ticket = current;
        }
        route = "ticket-status";
        headline = request.action === "done" ? `${classified.key} done` : `${classified.key} submitted for review`;
        if (request.note) {
          const comment = await addTicketComment(sql, nativeNumber, request.note, auth);
          steps.push({ kind: "comment", commentId: comment.id, ticketKey: classified.key });
        }
      } else if (classified.kind === "linked" && classified.issueId && classified.key) {
        // Linked Linear/GitHub work has no upstream write-back: record the
        // decision on the ticket in Projects and clear the inbox item.
        const comment = await addIssueComment(sql, classified.issueId, message, auth);
        steps.push({ kind: "comment", commentId: comment.id, ticketKey: null });
        route = "linked-comment";
        recordedOnly = true;
        headline =
          request.action === "done"
            ? `Recorded done on ${classified.key} (no upstream write-back)`
            : `Recorded submission on ${classified.key} (no upstream write-back)`;
      } else if (context.ping || context.board) {
        route = "inbox-archive";
        headline = "Marked done and archived";
      } else {
        throw new DeskActionError(400, `${request.action} needs a ticket or an inbox item`);
      }
      await markInbox(sql, actor, context, request.action === "done" ? "archive" : "read", steps);
    } else if (request.action === "unblock") {
      if (nativeNumber != null && classified.key) {
        const current = await getTicket(sql, nativeNumber);
        if (!current) throw new DeskActionError(404, "ticket not found");
        const before = current.blockedBy.map((ref) => ref.key);
        const plan = planUnblock(before, request.blocker);
        if (!plan.ok) {
          throw new DeskActionError(plan.status, plan.error);
        }
        if (plan.removed.length > 0) {
          const parsed = parseTicketPatch({ blockedBy: plan.keep }, actor);
          if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
          ticket = await patchTicket(sql, nativeNumber, parsed.value, auth, current.updatedAt);
          steps.push({ kind: "ticket-blocked-by", key: classified.key, from: before, to: plan.keep });
        } else {
          ticket = current;
        }
        // Clearing every blocker also clears the manual blocked label
        // (imported tickets can be blocked=true with no relations at
        // all); without this the recompute re-derives blocked and the
        // card comes straight back.
        if (!request.blocker && current.blocked) {
          await setManualBlocked(sql, current.id, false);
          steps.push({ kind: "ticket-blocked-flag", key: classified.key, from: true, to: false });
          ticket = (await getTicket(sql, nativeNumber)) ?? ticket;
        }
        route = "ticket-unblock";
        headline = plan.removed.length
          ? `${classified.key} unblocked (removed ${plan.removed.join(", ")})`
          : current.blocked
            ? `${classified.key} unblocked (cleared blocked flag)`
            : `${classified.key} was not blocked`;
        if (request.note) {
          const comment = await addTicketComment(sql, nativeNumber, request.note, auth);
          steps.push({ kind: "comment", commentId: comment.id, ticketKey: classified.key });
        }
      } else if (classified.kind === "linked" && classified.issueId && classified.key) {
        // Actually clear the blocker state in Projects (relations + flag),
        // not just a comment — a comment-only "unblock" left the card in
        // the pile forever. Upstream (Linear/GitHub) is not written back;
        // if the relation still exists there, sync may re-add it, and the
        // comment records Humza's call either way.
        const variants = [...new Set([classified.issueId, classified.key])];
        const found = await sql.query(
          `SELECT id FROM issues WHERE deleted_at IS NULL
             AND (id = ANY($1::text[]) OR identifier = ANY($1::text[]) OR display_id = ANY($1::text[]))
           ORDER BY CASE WHEN display_id = ANY($1::text[]) THEN 0 WHEN identifier = ANY($1::text[]) THEN 1 ELSE 2 END
           LIMIT 1`,
          [variants],
        );
        const issueId = (found[0] as Record<string, unknown> | undefined)?.id;
        if (issueId) {
          await sql.query(
            `DELETE FROM issue_relations
              WHERE lower(type) = 'blocks'
                AND (CASE WHEN direction = 'incoming' THEN issue_id ELSE related_issue_id END) = $1`,
            [String(issueId)],
          );
          await sql.query(
            `UPDATE issues SET blocked = false,
               raw = jsonb_set(coalesce(raw, '{}'::jsonb), '{blockedLabel}', 'false'::jsonb),
               labels = coalesce((
                 SELECT jsonb_agg(label) FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(labels) = 'array' THEN labels ELSE '[]'::jsonb END
                 ) AS label
                 WHERE lower(coalesce(label->>'name', trim(both '"' FROM label::text))) <> 'blocked'
               ), '[]'::jsonb)
             WHERE id = $1`,
            [String(issueId)],
          );
        }
        const comment = await addIssueComment(sql, classified.issueId, message, auth);
        steps.push({ kind: "comment", commentId: comment.id, ticketKey: null });
        route = "linked-comment";
        recordedOnly = true;
        headline = `${classified.key} unblocked in Projects (upstream relation unchanged)`;
      } else if (context.ping || context.board) {
        // Blocked ping/board item with no ticket attached: nothing to
        // unblock, but the tap must not 400 and bounce the card back.
        route = "mark-read-only";
        headline = "Marked read — no ticket attached to unblock";
      } else {
        throw new DeskActionError(400, "unblock needs a ticketRef");
      }
      await markInbox(sql, actor, context, "read", steps);
    } else {
      // approve / reject: core routing, self-approve matrix included.
      const plan = planDecisionReply({
        identity: actor,
        from: context.from,
        channel: request.target.channel ?? (context.ping ? "ping" : context.board ? "board" : "ticket"),
        pingId: context.ping?.id ?? null,
        boardId: context.board?.id ?? null,
        ticketRef: context.ticketRef,
      });
      route = plan.action;
      switch (plan.action) {
        case "native-comment": {
          const number = Number(plan.ticketKey.slice(4));
          const comment = await addTicketComment(sql, number, message, auth);
          steps.push({ kind: "comment", commentId: comment.id, ticketKey: plan.ticketKey });
          ticket = await getTicket(sql, number);
          headline = plan.self
            ? `${request.action === "approve" ? "Approved" : "Rejected"} — recorded on ${plan.ticketKey}, no self-message`
            : `${request.action === "approve" ? "Approved" : "Rejected"} — recorded on ${plan.ticketKey}`;
          break;
        }
        case "linked-comment": {
          const comment = await addIssueComment(sql, plan.issueId, message, auth);
          steps.push({ kind: "comment", commentId: comment.id, ticketKey: null });
          recordedOnly = true;
          headline = plan.self
            ? `${request.action === "approve" ? "Approved" : "Rejected"} — recorded on ${plan.ticketKey}, no self-message`
            : `${request.action === "approve" ? "Approved" : "Rejected"} — recorded on ${plan.ticketKey}`;
          break;
        }
        case "board-reply": {
          const parent = await getBoardPost(sql, plan.boardId, actor);
          if (!parent) throw new DeskActionError(404, "board post not found");
          const reply = await createBoardPost(
            sql,
            {
              author: actor,
              kind: "update",
              title: `Re: ${parent.title}`.slice(0, 160),
              body: message,
              links: [],
              audience: parent.audience,
              expiresAt: null,
              parentId: parent.parentId ?? parent.id,
              ticket: parent.ticket,
            },
            auth,
          );
          if (!reply) throw new DeskActionError(500, "board reply was not stored");
          steps.push({ kind: "board-reply", postId: reply.id });
          headline = `${request.action === "approve" ? "Approved" : "Rejected"} — recorded in the board thread`;
          break;
        }
        case "ping-reply": {
          const result = await createPings(
            sql,
            {
              sender: actor,
              recipients: [plan.to],
              broadcast: false,
              kind: "heads-up",
              priority: "normal",
              message: message.slice(0, 500),
              ticket: context.ticketRef,
              replyTo: plan.pingId,
              expiresAt: new Date(Date.now() + 168 * 3_600_000).toISOString(),
            },
            auth,
          );
          if (result.pings.length === 0) {
            const rejected = result.rejected[0];
            throw new DeskActionError(rejected?.status ?? 409, rejected?.error ?? "ping was rejected");
          }
          steps.push({
            kind: "correction",
            to: plan.to,
            ticketRef: context.ticketRef,
            channel: "ping",
            message: `Undo: please disregard my last decision (${request.action}) — I tapped it by mistake.`,
          });
          headline = `${request.action === "approve" ? "Approved" : "Rejected"} — reply sent to ${plan.to}`;
          break;
        }
        case "dialog": {
          await createDialog(
            sql,
            {
              sender: actor,
              recipients: [plan.to],
              message,
              channel: "inbox",
              ticket: context.ticketRef,
              replyTo: null,
              threadRef: null,
              externalRef: null,
            },
            auth,
          );
          steps.push({
            kind: "correction",
            to: plan.to,
            ticketRef: context.ticketRef,
            channel: "dialog",
            message: `Undo: please disregard my last decision (${request.action}) — I tapped it by mistake.`,
          });
          headline = `${request.action === "approve" ? "Approved" : "Rejected"} — sent to ${plan.to}`;
          break;
        }
        case "mark-read-only": {
          headline = plan.self ? "Marked read — that's your own item, no message to yourself" : "Marked read";
          break;
        }
      }
      await clearDecisionLabels(sql, actor, classified, nativeNumber, auth, steps);
      await markInbox(sql, actor, context, "read", steps);
    }
  } catch (error) {
    if (error instanceof DeskActionError) throw error;
    const undo = steps.length ? makeDeskUndo(request.action, actor, steps) : null;
    if (error instanceof TicketError || error instanceof PingError) {
      throw new DeskActionError(error.status, error.message, undo);
    }
    throw error;
  }

  return {
    ok: true,
    action: request.action,
    message: headline,
    route,
    recordedOnly,
    ticket,
    undo: makeDeskUndo(request.action, actor, steps),
  };
}

export interface DeskApproveAllItem {
  id: string;
  key: string | null;
  ok: boolean;
  message: string | null;
  route: string | null;
  recordedOnly: boolean | null;
  undo: DeskUndo | null;
  error: string | null;
  status: number | null;
}

export interface DeskApproveAllResult {
  ok: boolean;
  count: number;
  approved: string[];
  keys: string[];
  results: DeskApproveAllItem[];
  failed: { id: string; key: string | null; error: string; status: number }[];
  remaining: number;
  skipped: number;
  message: string;
}

export type DeskSnapshotLoader = (sql: Sql, agent: string) => Promise<{ decisionCards: DecisionCard[] }>;

function cardKey(card: DecisionCard): string | null {
  return card.ticket?.ref ?? card.actions[0]?.target.ticketRef ?? null;
}

/**
 * Approve every pending decision card that offers Approve. Each card
 * goes through `runDeskAction` so routing, side effects and undo stay
 * identical to a single tap. Per-item errors are collected, never dropped.
 */
export async function runDeskApproveAll(
  sql: Sql,
  request: DeskApproveAllRequest,
  auth: AgentAuth,
  loadDesk: DeskSnapshotLoader,
): Promise<DeskApproveAllResult> {
  const agent = request.agent ?? auth.agent;
  const snapshot = await loadDesk(sql, agent);
  const selection = selectApproveAllCards(snapshot.decisionCards, request);
  const results: DeskApproveAllItem[] = [];
  const failed: DeskApproveAllResult["failed"] = [];

  for (const id of selection.missingIds) {
    const item: DeskApproveAllItem = {
      id,
      key: null,
      ok: false,
      message: null,
      route: null,
      recordedOnly: null,
      undo: null,
      error: "card is no longer pending",
      status: 404,
    };
    results.push(item);
    failed.push({ id, key: null, error: item.error!, status: 404 });
  }

  for (const card of selection.selected) {
    const approve = cardApproveAction(card);
    const key = cardKey(card);
    if (!approve) {
      const item: DeskApproveAllItem = {
        id: card.id,
        key,
        ok: false,
        message: null,
        route: null,
        recordedOnly: null,
        undo: null,
        error: "card does not offer Approve",
        status: 400,
      };
      results.push(item);
      failed.push({ id: card.id, key, error: item.error!, status: 400 });
      continue;
    }
    try {
      const outcome = await runDeskAction(
        sql,
        { action: "approve", target: approve.target, note: request.note, blocker: null },
        auth,
      );
      results.push({
        id: card.id,
        key,
        ok: true,
        message: outcome.message,
        route: outcome.route,
        recordedOnly: outcome.recordedOnly,
        undo: outcome.undo,
        error: null,
        status: 200,
      });
    } catch (error) {
      const status = error instanceof DeskActionError ? error.status : 500;
      const message = error instanceof Error ? error.message : "approve failed";
      results.push({
        id: card.id,
        key,
        ok: false,
        message: null,
        route: null,
        recordedOnly: null,
        undo: error instanceof DeskActionError ? error.undo : null,
        error: message,
        status,
      });
      failed.push({ id: card.id, key, error: message, status });
    }
  }

  const approvedItems = results.filter((item) => item.ok);
  const approved = approvedItems.map((item) => item.id);
  const keys = approvedItems.map((item) => item.key).filter((key): key is string => Boolean(key));
  const remaining = selection.remaining.length;
  const skipped = selection.skipped.length;
  const count = approved.length;
  let message =
    count === 0 && failed.length === 0
      ? "Nothing pending to approve"
      : failed.length === 0
        ? `Approved ${count} item${count === 1 ? "" : "s"}`
        : `Approved ${count} item${count === 1 ? "" : "s"}, ${failed.length} failed`;
  if (remaining > 0) message += `; ${remaining} still pending (cap ${selection.selected.length})`;

  return {
    ok: failed.length === 0,
    count,
    approved,
    keys,
    results,
    failed,
    remaining,
    skipped,
    message,
  };
}

// ---- undo / redo --------------------------------------------------------------

async function applyUndoStep(sql: Sql, step: DeskUndoStep, auth: AgentAuth): Promise<DeskUndoStep | null> {
  const actor = auth.agent;
  switch (step.kind) {
    case "ticket-status": {
      const number = Number(step.key.slice(4));
      const current = await getTicket(sql, number);
      if (!current) throw new DeskActionError(404, "ticket not found");
      if (current.status !== step.to) {
        throw new DeskActionError(409, `${step.key} is now ${current.status}, not ${step.to} — undo would clobber a later change`);
      }
      const parsed = parseTicketPatch({ status: step.from }, actor);
      if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
      await patchTicket(sql, number, parsed.value, auth, current.updatedAt);
      return { kind: "ticket-status", key: step.key, from: step.to, to: step.from };
    }
    case "ticket-blocked-by": {
      const number = Number(step.key.slice(4));
      const current = await getTicket(sql, number);
      if (!current) throw new DeskActionError(404, "ticket not found");
      const now = current.blockedBy.map((ref) => ref.key).sort();
      if (JSON.stringify(now) !== JSON.stringify([...step.to].sort())) {
        throw new DeskActionError(409, `${step.key} blockers changed since — undo would clobber them`);
      }
      const parsed = parseTicketPatch({ blockedBy: step.from }, actor);
      if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
      await patchTicket(sql, number, parsed.value, auth, current.updatedAt);
      return { kind: "ticket-blocked-by", key: step.key, from: step.to, to: step.from };
    }
    case "ticket-labels": {
      const classified = classifyTicketRef(step.key);
      if (classified.kind === "native") {
        const number = Number(step.key.slice(4));
        const current = await getTicket(sql, number);
        if (!current) throw new DeskActionError(404, "ticket not found");
        const now = [...current.labels].sort();
        if (JSON.stringify(now) !== JSON.stringify([...step.to].sort())) {
          throw new DeskActionError(409, `${step.key} labels changed since — undo would clobber them`);
        }
        const parsed = parseTicketPatch({ labels: step.from }, actor);
        if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
        await patchTicket(sql, number, parsed.value, auth, current.updatedAt);
      } else if (classified.issueId) {
        const names = await linkedLabelNames(sql, classified.issueId);
        if (!names) throw new DeskActionError(404, "ticket not found");
        await setLinkedLabels(sql, classified.issueId, step.to, step.from);
      }
      return { kind: "ticket-labels", key: step.key, from: step.to, to: step.from };
    }
    case "ticket-blocked-flag": {
      const number = Number(step.key.slice(4));
      const current = await getTicket(sql, number);
      if (!current) throw new DeskActionError(404, "ticket not found");
      await setManualBlocked(sql, current.id, step.from);
      return { kind: "ticket-blocked-flag", key: step.key, from: step.to, to: step.from };
    }
    case "comment": {
      const rows = await sql`UPDATE comments
        SET deleted_at = now(), updated_at = now()
        WHERE id = ${step.commentId} AND source_kind = 'projects' AND deleted_at IS NULL
        RETURNING id`;
      if (rows.length === 0) throw new DeskActionError(409, "that comment is already gone");
      return null; // soft-deleted; redo would need an undelete the API does not offer
    }
    case "board-reply": {
      const rows = await sql`UPDATE agent_board_posts SET expires_at = now()
        WHERE id = ${step.postId} AND author = ${actor} RETURNING id`;
      if (rows.length === 0) throw new DeskActionError(409, "that board reply is already gone");
      return null;
    }
    case "correction": {
      if (step.channel === "ping") {
        await createPings(
          sql,
          {
            sender: actor,
            recipients: [step.to],
            broadcast: false,
            kind: "heads-up",
            priority: "normal",
            message: step.message.slice(0, 500),
            ticket: step.ticketRef,
            replyTo: null,
            expiresAt: new Date(Date.now() + 168 * 3_600_000).toISOString(),
          },
          auth,
        );
      } else {
        await createDialog(
          sql,
          {
            sender: actor,
            recipients: [step.to],
            message: step.message,
            channel: "inbox",
            ticket: step.ticketRef,
            replyTo: null,
            threadRef: null,
            externalRef: null,
          },
          auth,
        );
      }
      return null;
    }
    case "inbox-state": {
      const apply = step.channel === "ping" ? applyPingState : applyBoardState;
      // Restore archive first, then read state, so unread+unarchived lands.
      await apply(sql, {
        agent: actor,
        action: step.archived ? "archive" : "unarchive",
        all: false,
        ids: [step.id],
        snoozedUntil: null,
      });
      await apply(sql, {
        agent: actor,
        action: step.read ? "read" : "unread",
        all: false,
        ids: [step.id],
        snoozedUntil: null,
      });
      return null;
    }
    case "ticket-created": {
      await deleteTicket(sql, Number(step.key.slice(4)), auth);
      return { kind: "ticket-deleted", key: step.key };
    }
    case "ticket-deleted": {
      await restoreTicket(sql, Number(step.key.slice(4)), auth);
      return { kind: "ticket-created", key: step.key };
    }
  }
}

export async function runDeskUndo(sql: Sql, undo: DeskUndo, auth: AgentAuth) {
  if (undo.actor !== auth.agent && auth.agent !== "humza") {
    throw new DeskActionError(403, "only the agent who took the action can undo it");
  }
  const redoSteps: DeskUndoStep[] = [];
  try {
    for (const step of [...undo.steps].reverse()) {
      const redo = await applyUndoStep(sql, step, auth);
      if (redo) redoSteps.unshift(redo);
    }
  } catch (error) {
    if (error instanceof DeskActionError) throw error;
    if (error instanceof TicketError || error instanceof PingError) {
      throw new DeskActionError(error.status, error.message);
    }
    throw error;
  }
  return {
    ok: true as const,
    undone: undo.action,
    message: `Undid ${undo.action}`,
    redo: redoSteps.length ? makeDeskUndo(`redo-${undo.action}`, auth.agent, redoSteps) : null,
  };
}

// ---- quick submit -------------------------------------------------------------

export async function quickSubmit(sql: Sql, submit: QuickSubmit, auth: AgentAuth) {
  const parsed = parseTicketCreate(
    {
      type: submit.type,
      title: submit.title,
      body: submit.body ?? undefined,
      agent: submit.agent,
      project: submit.project ?? undefined,
      status: "todo",
      priority: submit.priority ?? undefined,
      labels: submit.labels.length ? submit.labels : undefined,
    },
    auth.agent,
  );
  if (!parsed.ok) throw new DeskActionError(parsed.status, parsed.error);
  const ticket = await createTicket(sql, parsed.value, auth);
  return {
    ok: true as const,
    message: `Created ${ticket.key} for ${ticket.agent ?? submit.agent}`,
    ticket,
    undo: makeDeskUndo("quick-submit", auth.agent, [{ kind: "ticket-created", key: ticket.key }]),
  };
}

// ---- grouped recent updates ---------------------------------------------------

export async function deskUpdates(sql: Sql, query: DeskUpdatesQuery) {
  const since = new Date(Date.now() - query.days * 86_400_000).toISOString();
  const feed = await listChanges(sql, {
    query: {
      cursor: { at: since, id: "" },
      explicitSince: true,
      types: ["tickets", "issues", "comments", "board", "pings"],
      agent: query.scope === "mine" ? query.agent : null,
      project: null,
      limit: 200,
    },
    scopedAgent: null,
  });
  const projectIds = [...new Set(feed.changes.map((change) => change.projectId).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (projectIds.length) {
    const rows = await sql`SELECT id, name FROM projects
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(projectIds)}::jsonb))`;
    for (const row of rows as Record<string, unknown>[]) {
      names.set(String(row.id), text(row.name) ?? String(row.id));
    }
  }
  // The changes feed pages oldest-first; for a readable recent feed take
  // the newest window by re-reading from the tail when it overflows.
  let changes = feed.changes;
  if (feed.hasMore) {
    const tail = await listChanges(sql, {
      query: {
        cursor: { at: new Date(Date.now() - Math.min(query.days, 2) * 86_400_000).toISOString(), id: "" },
        explicitSince: true,
        types: ["tickets", "issues", "comments", "board", "pings"],
        agent: query.scope === "mine" ? query.agent : null,
        project: null,
        limit: 200,
      },
      scopedAgent: null,
    });
    const byId = new Map([...changes, ...tail.changes].map((change) => [change.id, change]));
    changes = [...byId.values()];
  }
  const grouped = groupDeskUpdates(
    changes.map((change) => ({
      ...change,
      projectName: change.projectId ? (names.get(change.projectId) ?? null) : null,
    })),
    { groupBy: query.groupBy, tz: query.tz, limit: query.limit },
  );
  return {
    agent: query.agent,
    scope: query.scope,
    days: query.days,
    groupBy: query.groupBy,
    tz: query.tz,
    generatedAt: new Date().toISOString(),
    total: grouped.total,
    collapsed: grouped.collapsed,
    groups: grouped.groups,
  };
}

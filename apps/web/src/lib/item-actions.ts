/**
 * Testable request-building for ItemActions (PRJ-704).
 *
 * Routing decisions live in @pm/core (`planDecisionReply`/`planAssign`)
 * so web and worker agree; this module turns a plan into the exact
 * HTTP request + toast, with no DOM/React, so the whole matrix is
 * unit-tested in item-actions.test.ts.
 */
import {
  planAssign,
  planConvert,
  planDecisionReply,
  planItemState,
  planPingPerson,
  type AssignRoute,
  type DecisionItemInput,
  type DecisionRoute,
} from "@pm/core";
import { agentLabel } from "@/lib/agents";

export { planAssign, planConvert, planDecisionReply, planItemState, planPingPerson };
export type { AssignRoute, DecisionItemInput, DecisionRoute };

export interface PlannedRequest {
  path: string;
  method: "POST" | "PATCH";
  body: Record<string, unknown>;
  /** Success toast once the request (and mark-read) completes. */
  toast: string;
}

/**
 * The request that records/sends a reply or decision, or null when the
 * plan is mark-read-only (recipient would be yourself and there is no
 * ticket/board to record on — marking read IS the success).
 */
export function replyRequest(
  item: DecisionItemInput,
  text: string,
): { plan: DecisionRoute; request: PlannedRequest | null; toast: string } {
  const plan = planDecisionReply(item);
  const body = text.trim();
  switch (plan.action) {
    case "native-comment":
      return {
        plan,
        request: { path: `/api/tickets/${plan.ticketKey}/comments`, method: "POST", body: { body }, toast: `Recorded on ${plan.ticketKey}` },
        toast: `Recorded on ${plan.ticketKey}`,
      };
    case "linked-comment":
      return {
        plan,
        request: {
          path: `/api/issues/${encodeURIComponent(plan.issueId)}/comments`,
          method: "POST",
          body: { body },
          toast: `Recorded on ${plan.ticketKey} — no need to message yourself`,
        },
        toast: `Recorded on ${plan.ticketKey} — no need to message yourself`,
      };
    case "board-reply":
      return {
        plan,
        request: {
          path: `/api/board/${encodeURIComponent(plan.boardId)}/replies`,
          method: "POST",
          body: { body },
          toast: "Recorded on your board post — no need to message yourself",
        },
        toast: "Recorded on your board post — no need to message yourself",
      };
    case "ping-reply":
      return {
        plan,
        request: {
          path: "/api/pings",
          method: "POST",
          body: {
            to: plan.to,
            kind: "heads-up",
            message: body.slice(0, 500),
            ticket: item.ticketRef ?? undefined,
            replyTo: plan.pingId,
          },
          toast: `Reply sent to ${agentLabel(plan.to)}`,
        },
        toast: `Reply sent to ${agentLabel(plan.to)}`,
      };
    case "dialog":
      return {
        plan,
        request: {
          path: "/api/dialog",
          method: "POST",
          body: { to: plan.to, channel: "inbox", message: body, ticket: item.ticketRef ?? undefined },
          toast: `Reply sent to ${agentLabel(plan.to)}`,
        },
        toast: `Reply sent to ${agentLabel(plan.to)}`,
      };
    case "mark-read-only":
      return {
        plan,
        request: null,
        toast: plan.self
          ? "Marked read — that's your own item, no need to message yourself"
          : "Marked read",
      };
  }
}

export function assignRequest(
  item: DecisionItemInput & { title: string },
  assignTo: string,
): { plan: AssignRoute; request: PlannedRequest | null; toast: string } {
  const plan = planAssign(item, assignTo);
  switch (plan.action) {
    case "native-patch":
      return {
        plan,
        request: {
          path: `/api/tickets/${plan.ticketKey}`,
          method: "PATCH",
          body: { agent: assignTo },
          toast: `${plan.ticketKey} assigned to ${agentLabel(assignTo)}`,
        },
        toast: `${plan.ticketKey} assigned to ${agentLabel(assignTo)}`,
      };
    case "ping-assign":
      return {
        plan,
        request: {
          path: `/api/pings/${encodeURIComponent(plan.pingId)}/assign`,
          method: "POST",
          body: { to: plan.to },
          toast: plan.self ? "Assigned to you — it's in your inbox" : `Assigned to ${agentLabel(plan.to)}`,
        },
        toast: plan.self ? "Assigned to you — it's in your inbox" : `Assigned to ${agentLabel(plan.to)}`,
      };
    case "linked-comment": {
      const toast = `Recorded on ${plan.ticketKey} — assigned to ${agentLabel(assignTo)}`;
      return {
        plan,
        request: {
          path: `/api/issues/${encodeURIComponent(plan.issueId)}/comments`,
          method: "POST",
          body: { body: `Assigned to ${assignTo}.` },
          toast,
        },
        toast,
      };
    }
    case "ping":
      return {
        plan,
        request: {
          path: "/api/pings",
          method: "POST",
          body: {
            to: plan.to,
            kind: "heads-up",
            message: `Assigned to you: ${item.title}`.slice(0, 500),
            ticket: item.ticketRef ?? undefined,
          },
          toast: `Pinged ${agentLabel(plan.to)} to pick this up`,
        },
        toast: `Pinged ${agentLabel(plan.to)} to pick this up`,
      };
    case "mark-read-only":
      return { plan, request: null, toast: "Assigned to you — marked handled, no self-ping" };
  }
}

/** Hint under the reply box explaining where the reply will land. */
export function replyHint(item: DecisionItemInput): string {
  const plan = planDecisionReply(item);
  switch (plan.action) {
    case "native-comment":
      return `Posts a comment on ${plan.ticketKey}; no ping loop.`;
    case "linked-comment":
      return `Records on ${plan.ticketKey} in Projects; you won't message yourself.`;
    case "board-reply":
      return "Records in this board thread; you won't message yourself.";
    case "ping-reply":
    case "dialog":
      return `Sends one reply to ${agentLabel(plan.to)} and marks this read.`;
    case "mark-read-only":
      return "Your own item: deciding just marks it read — no message to yourself.";
  }
}

/** Reply/decision controls are always usable: worst case is mark-read. */
export function canDecide(_item: DecisionItemInput): boolean {
  return true;
}

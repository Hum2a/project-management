import { canonicalAgentKey } from "./agents.ts";
import { boardAgentKey } from "./board.ts";
import { ticketRefParts } from "./inbox.ts";

/**
 * Decision / reply routing for pings, inbox and board items (PRJ-704).
 *
 * The bug this prevents: ticket-channel inbox items set `from` to the
 * ticket's assignee. For Humza's own Linear/GitHub tickets that is
 * `humza`, the ref is not a native PRJ ticket, and the old UI fell
 * through to a dialog/ping addressed to the sender — i.e. to himself —
 * which the loop guard rightly rejects ("cannot message yourself").
 *
 * The rule, shared by web and worker so they cannot drift:
 * a decision is NEVER addressed to the acting identity. When the only
 * recipient would be yourself, the decision is recorded where the work
 * lives instead — a comment on the ticket (native or linked), a board
 * thread reply, or, with nowhere to record it, a passive mark-read.
 * Aliases count: turtwig acting on a muse item is still self.
 */

export const DECISION_TEMPLATES = [
  { id: "approve", label: "Approve", body: "Approved — go ahead." },
  { id: "reject", label: "Reject", body: "Not approved — please don't do that; park it and tell me the alternatives." },
  { id: "default", label: "Use your default", body: "Use your recommended default and keep moving — no need to wait on me." },
  { id: "defer", label: "Defer", body: "Deferring this for now — leave it parked and I'll come back to it." },
] as const;

export type DecisionTemplateId = (typeof DECISION_TEMPLATES)[number]["id"];

export type DecisionChannel = "ping" | "board" | "comment" | "dialog" | "ticket" | "notification" | "unknown";

export interface DecisionItemInput {
  /** Acting identity (signed-in agent), null for admin/unknown. */
  identity: string | null | undefined;
  /** Item sender/author/assignee — the would-be reply recipient. */
  from: string | null | undefined;
  channel?: string | null;
  pingId?: string | null;
  boardId?: string | null;
  /** Any ticket ref shape: PRJ-1, linear:ADE-66, ADE-66, github:o/r#1, URL. */
  ticketRef?: string | null;
}

export type TicketRefKind = "native" | "linked" | "none";

export interface ClassifiedTicketRef {
  kind: TicketRefKind;
  /** Human key: PRJ-1 / ADE-66 / owner/repo#1. */
  key: string | null;
  /** Id for POST /api/issues/:id/comments (linked) — the raw display id. */
  issueId: string | null;
}

const NATIVE_REF = /^(?:projects:)?PRJ-(\d+)$/i;
const GITHUB_REF = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/i;
const LINEAR_REF = /^linear:(?:[a-z0-9][a-z0-9-]*:)?([A-Za-z][A-Za-z0-9]*-\d+)$/i;
const BARE_LINEAR_REF = /^([A-Z][A-Z0-9]{1,9}-\d+)$/;

/** Classify a ticket ref for decision recording. URLs unwrap when possible. */
export function classifyTicketRef(value: string | null | undefined): ClassifiedTicketRef {
  const raw = value?.trim() ?? "";
  if (!raw) return { kind: "none", key: null, issueId: null };
  if (/^https?:\/\//i.test(raw)) {
    const projects = raw.match(/\/issues\/([^/?#]+)/);
    if (projects?.[1] && /projects\.humza\.website/i.test(raw)) {
      let inner = projects[1];
      try { inner = decodeURIComponent(inner); } catch { /* keep raw */ }
      const classified = classifyTicketRef(inner);
      if (classified.kind !== "none") return classified;
    }
    const gh = raw.match(/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)/i);
    if (gh?.[1] && gh[2]) return classifyTicketRef(`github:${gh[1]}#${gh[2]}`);
    const lin = raw.match(/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)/i);
    if (lin?.[1]) return classifyTicketRef(`linear:${lin[1]}`);
    return { kind: "none", key: null, issueId: null };
  }
  const native = raw.match(NATIVE_REF);
  if (native?.[1]) return { kind: "native", key: `PRJ-${native[1]}`, issueId: `PRJ-${native[1]}` };
  const gh = raw.match(GITHUB_REF);
  if (gh?.[1] && gh[2]) {
    return { kind: "linked", key: `${gh[1]}#${gh[2]}`, issueId: `github:${gh[1]}#${gh[2]}` };
  }
  const linear = raw.match(LINEAR_REF)?.[1] ?? raw.match(BARE_LINEAR_REF)?.[1];
  if (linear) {
    const key = linear.toUpperCase();
    // display_id in the archive is linear:ADE-66; the resolver also
    // matches identifier ADE-66, so either form resolves.
    return { kind: "linked", key, issueId: `linear:${key}` };
  }
  // Unknown shape: still try the unified issue resolver with the raw ref
  // rather than messaging a human about it.
  const parts = ticketRefParts(raw);
  return parts ? { kind: "linked", key: parts.key, issueId: raw } : { kind: "none", key: null, issueId: null };
}

/** Canonical acting identity, or null when unknown/admin. */
export function decisionIdentity(identity: string | null | undefined): string | null {
  return identity ? boardAgentKey(identity) ?? canonicalAgentKey(identity) : null;
}

/** True when addressing `recipient` from `identity` would be a self-message. */
export function isSelfRecipient(
  identity: string | null | undefined,
  recipient: string | null | undefined,
): boolean {
  const me = decisionIdentity(identity);
  const them = recipient ? boardAgentKey(recipient) ?? canonicalAgentKey(recipient) : null;
  return Boolean(me && them && me === them);
}

export type DecisionRoute =
  /** POST /api/tickets/:key/comments — passive, no ping loop. */
  | { action: "native-comment"; ticketKey: string; self: boolean; reason: string }
  /** POST /api/issues/:id/comments — Projects comment on a Linear/GitHub issue. */
  | { action: "linked-comment"; ticketKey: string; issueId: string; self: boolean; reason: string }
  /** POST /api/board/:id/replies — decision recorded in the board thread. */
  | { action: "board-reply"; boardId: string; self: boolean; reason: string }
  /** POST /api/pings replyTo the sender (never self). */
  | { action: "ping-reply"; to: string; pingId: string; self: false; reason: string }
  /** POST /api/dialog to the sender (never self). */
  | { action: "dialog"; to: string; self: false; reason: string }
  /** Nowhere to record and recipient is self/absent: mark read, toast success. */
  | { action: "mark-read-only"; self: boolean; reason: string };

/**
 * Where a reply/decision for this item must go. Exhaustive over
 * channel × ticket-ref kind × sender-vs-identity; see decision.test.ts
 * for the matrix. Invariant: ping-reply/dialog recipients are never
 * the acting identity (aliases included).
 */
export function planDecisionReply(item: DecisionItemInput): DecisionRoute {
  const ref = classifyTicketRef(item.ticketRef);
  const recipient = item.from ? boardAgentKey(item.from) ?? canonicalAgentKey(item.from) : null;
  const self = isSelfRecipient(item.identity, item.from);
  const channel = (item.channel ?? "unknown") as DecisionChannel;

  // Native tickets always take a comment: it notifies watchers/mentions
  // passively and can never loop, whoever sent the item.
  if (ref.kind === "native" && ref.key) {
    return { action: "native-comment", ticketKey: ref.key, self, reason: "native ticket comment" };
  }

  if (self || !recipient) {
    // The PRJ-704 case: record on the linked ticket instead of
    // messaging yourself about your own ticket.
    if (ref.kind === "linked" && ref.key && ref.issueId) {
      return {
        action: "linked-comment",
        ticketKey: ref.key,
        issueId: ref.issueId,
        self,
        reason: self ? "recipient is the acting identity; record on the linked ticket" : "no recipient; record on the linked ticket",
      };
    }
    if (item.boardId) {
      return { action: "board-reply", boardId: item.boardId, self, reason: "own board post; record in its thread" };
    }
    return {
      action: "mark-read-only",
      self,
      reason: self ? "recipient is the acting identity and there is no ticket/board to record on" : "no recipient and nowhere to record",
    };
  }

  // A real other agent is waiting: notify them. Ping items reply in
  // their chain; everything else (ticket/board/comment/dialog items
  // about a linked ticket or no ticket) uses the dialog log.
  if (item.pingId || channel === "ping") {
    if (item.pingId) return { action: "ping-reply", to: recipient, pingId: item.pingId, self: false, reason: "reply in the ping chain" };
  }
  return { action: "dialog", to: recipient, self: false, reason: "notify the sender via dialog" };
}

export type AssignRoute =
  | { action: "native-patch"; ticketKey: string; self: boolean; reason: string }
  | { action: "ping-assign"; pingId: string; to: string; self: boolean; reason: string }
  | { action: "linked-comment"; ticketKey: string; issueId: string; self: true; reason: string }
  | { action: "ping"; to: string; self: false; reason: string }
  | { action: "mark-read-only"; self: true; reason: string };

/**
 * Assign audit (PRJ-704): assigning to yourself must not ping yourself.
 * Native assignment is a PATCH (self is fine), ping items reassign the
 * ping itself, a linked ticket gets a comment, and with no ticket the
 * assignment is simply recorded by marking the item handled.
 * Assigning a ping back to its sender is rejected by the server, so
 * that case also records on the ticket / marks handled instead.
 */
export function planAssign(item: DecisionItemInput, assignTo: string): AssignRoute {
  const ref = classifyTicketRef(item.ticketRef);
  const to = boardAgentKey(assignTo) ?? canonicalAgentKey(assignTo) ?? assignTo;
  const self = isSelfRecipient(item.identity, to);
  const backToSender = isSelfRecipient(item.from, to) && Boolean(item.pingId);

  if (ref.kind === "native" && ref.key) {
    return { action: "native-patch", ticketKey: ref.key, self, reason: "native ticket assignment" };
  }
  if (item.pingId && !backToSender) {
    return { action: "ping-assign", pingId: item.pingId, to, self, reason: "reassign the ping itself" };
  }
  if (self || backToSender) {
    if (ref.kind === "linked" && ref.key && ref.issueId) {
      return {
        action: "linked-comment",
        ticketKey: ref.key,
        issueId: ref.issueId,
        self: true,
        reason: backToSender ? "cannot assign a ping back to its sender; record on the ticket" : "assigning to yourself; record on the linked ticket",
      };
    }
    return { action: "mark-read-only", self: true, reason: "assigning to yourself with no ticket to record on" };
  }
  return { action: "ping", to, self: false, reason: "ping the assignee to pick it up" };
}

/** Convert/snooze/archive never address a recipient, so self is safe. */
export function planConvert(item: DecisionItemInput, assignTo: string): { action: "convert"; to: string; self: boolean; reason: string } {
  return {
    action: "convert",
    to: boardAgentKey(assignTo) ?? assignTo,
    self: isSelfRecipient(item.identity, assignTo),
    reason: "ticket creation notifies watchers except the creator; self-assignment is safe",
  };
}

export function planItemState(action: "snoozed" | "archived"): { action: "snoozed" | "archived"; self: true; reason: string } {
  return { action, self: true, reason: "recipient state only; never messages anyone" };
}

/** Board "ping author" / quick-action "ping assignee" guard. */
export function planPingPerson(
  identity: string | null | undefined,
  recipient: string | null | undefined,
): { action: "ping"; to: string; self: false } | { action: "suppress-self"; self: true; reason: string } {
  const to = recipient ? boardAgentKey(recipient) ?? canonicalAgentKey(recipient) : null;
  if (!to || isSelfRecipient(identity, to)) {
    return { action: "suppress-self", self: true, reason: to ? "that is you; no ping needed" : "no recipient" };
  }
  return { action: "ping", to, self: false };
}

/**
 * Server-side graceful suppression (defence in depth for cached/old
 * clients): a sole-self ping/dialog that carries a ticket ref is
 * recorded as a ticket comment instead of failing with
 * "cannot message yourself". Without a ticket it stays a 400 — there
 * is nothing to record and the loop guard is doing its job.
 */
export function planSelfMessageSuppression(input: {
  identity: string;
  recipients: readonly string[];
  ticketRef?: string | null;
  message: string;
}):
  | { action: "record-comment"; ref: ClassifiedTicketRef; message: string }
  | { action: "strip-self"; recipients: string[] }
  | { action: "proceed" }
  | { action: "reject" } {
  const others = input.recipients.filter((recipient) => !isSelfRecipient(input.identity, recipient));
  if (others.length === input.recipients.length) return { action: "proceed" };
  if (others.length > 0) return { action: "strip-self", recipients: others };
  const ref = classifyTicketRef(input.ticketRef);
  if (ref.kind !== "none" && input.message.trim()) {
    return { action: "record-comment", ref, message: input.message.trim() };
  }
  return { action: "reject" };
}

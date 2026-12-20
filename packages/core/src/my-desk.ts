/**
 * My Desk human-first backend contract (PRJ-983).
 *
 * Pure logic shared by the Worker and (in the frontend batch) the web UI:
 * one-tap action parsing, the reversible undo descriptor, quick-submit
 * defaults, decision-card assembly and the readable grouped updates feed.
 * The Worker owns SQL and execution; every rule that decides *what an
 * action means* lives here so API, CLI, client and UI cannot drift.
 *
 * Undo model: a successful action returns an `undo` descriptor carrying
 * the exact inverse steps (previous status, previous blockedBy, created
 * comment id, previous inbox read/archive state, …). POSTing it back to
 * /api/desk/actions/undo applies the inverse, guarded by current-state
 * checks (a ticket someone else moved since is a 409, never clobbered).
 * The descriptor is not a secret — flat permissions mean the caller could
 * make those edits anyway — but it is actor-bound and expires.
 */
import { agentIdentity, canonicalAgentKey } from "./agents.ts";
import { boardAgentKey } from "./board.ts";
import { classifyTicketRef } from "./decision.ts";

// ---- one-tap actions --------------------------------------------------------

export const DESK_ACTIONS = ["done", "approve", "reject", "unblock", "submit"] as const;
export type DeskAction = (typeof DESK_ACTIONS)[number];

export const DESK_ACTION_LABELS: Record<DeskAction, string> = {
  done: "Done",
  approve: "Approve",
  reject: "Reject",
  unblock: "Unblock",
  submit: "Submit for review",
};

export interface DeskActionTarget {
  /** Inbox channel the card came from, when it came from the inbox. */
  channel: "ping" | "board" | "comment" | "dialog" | "ticket" | null;
  /** Any ticket ref shape: PRJ-1, ADE-66, linear:ADE-66, github:o/r#1, URL. */
  ticketRef: string | null;
  pingId: string | null;
  boardId: string | null;
}

export interface DeskActionRequest {
  action: DeskAction;
  target: DeskActionTarget;
  /** Optional human note appended to the recorded decision. */
  note: string | null;
  /** Unblock only: the one blocker to remove (omit = clear all). */
  blocker: string | null;
}

export type DeskResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 401; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const CHANNELS = ["ping", "board", "comment", "dialog", "ticket"] as const;

function optionalId(value: unknown, field: string): DeskResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !ID_PATTERN.test(value.trim())) {
    return { ok: false, status: 400, error: `${field} must be an id` };
  }
  return { ok: true, value: value.trim() };
}

function optionalRef(value: unknown, field: string): DeskResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !value.trim() || value.trim().length > 300) {
    return { ok: false, status: 400, error: `${field} must be a ticket ref` };
  }
  return { ok: true, value: value.trim() };
}

/**
 * Parse `{ action, target: { channel?, ticketRef?, pingId?, boardId? },
 * note?, blocker? }`. Flat `{ action, ticketRef, pingId, boardId }` is
 * accepted too, so a decision card's `actions[].target` can be posted
 * back verbatim either way. At least one of ticketRef/pingId/boardId is
 * required — an action with nowhere to land is a 400, not a silent no-op.
 */
export function parseDeskAction(body: unknown): DeskResult<DeskActionRequest> {
  if (!isRecord(body)) return { ok: false, status: 400, error: "body must be an object" };
  const actionRaw = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
  if (!(DESK_ACTIONS as readonly string[]).includes(actionRaw)) {
    return { ok: false, status: 400, error: `action must be one of ${DESK_ACTIONS.join(", ")}` };
  }
  const action = actionRaw as DeskAction;
  const targetRaw = isRecord(body.target) ? body.target : body;
  const channelRaw = targetRaw.channel;
  let channel: DeskActionTarget["channel"] = null;
  if (channelRaw != null && channelRaw !== "") {
    if (typeof channelRaw !== "string" || !(CHANNELS as readonly string[]).includes(channelRaw)) {
      return { ok: false, status: 400, error: `channel must be one of ${CHANNELS.join(", ")}` };
    }
    channel = channelRaw as DeskActionTarget["channel"];
  }
  const ticketRef = optionalRef(targetRaw.ticketRef ?? targetRaw.ticket, "ticketRef");
  if (!ticketRef.ok) return ticketRef;
  const pingId = optionalId(targetRaw.pingId, "pingId");
  if (!pingId.ok) return pingId;
  const boardId = optionalId(targetRaw.boardId, "boardId");
  if (!boardId.ok) return boardId;
  if (!ticketRef.value && !pingId.value && !boardId.value) {
    return { ok: false, status: 400, error: "target needs a ticketRef, pingId or boardId" };
  }
  // Submit needs a ticket. Unblock may target a ping/board item whose
  // ticket is resolved server-side (or absent — then it mark-reads);
  // rejecting it here was the desk bounce-back bug.
  if (action === "submit" && !ticketRef.value) {
    return { ok: false, status: 400, error: "submit needs a ticketRef" };
  }
  let note: string | null = null;
  if (body.note != null && body.note !== "") {
    if (typeof body.note !== "string" || body.note.trim().length > 2_000) {
      return { ok: false, status: 400, error: "note must be at most 2000 characters" };
    }
    note = body.note.trim();
  }
  const blocker = optionalRef(body.blocker, "blocker");
  if (!blocker.ok) return blocker;
  if (blocker.value && action !== "unblock") {
    return { ok: false, status: 400, error: "blocker is only valid with action unblock" };
  }
  return {
    ok: true,
    value: {
      action,
      target: { channel, ticketRef: ticketRef.value, pingId: pingId.value, boardId: boardId.value },
      note,
      blocker: blocker.value,
    },
  };
}

// ---- approve-all ------------------------------------------------------------

export const DESK_CARD_KINDS = ["decision", "blocked", "review", "mention", "message"] as const;
export type DeskCardKind = (typeof DESK_CARD_KINDS)[number];
export type DeskCardKindFilter = "all" | DeskCardKind;

/** Same cap as GET /api/desk decisionCards (slice 0..50). */
export const DESK_APPROVE_ALL_LIMIT = 50;

export interface DeskApproveAllRequest {
  /** Whose desk to read; null = the authenticated actor. */
  agent: string | null;
  kind: DeskCardKindFilter;
  query: string | null;
  /** Optional allow-list of decision-card ids currently shown in the UI. */
  cardIds: string[] | null;
  note: string | null;
}

/**
 * Parse `{ agent?, kind?, query?, cardIds?, note? }`. Empty body approves
 * every pending decision card that offers Approve on the caller's desk.
 */
export function parseDeskApproveAll(body: unknown): DeskResult<DeskApproveAllRequest> {
  if (body == null) body = {};
  if (!isRecord(body)) return { ok: false, status: 400, error: "body must be an object" };

  let agent: string | null = null;
  if (body.agent != null && body.agent !== "") {
    if (typeof body.agent !== "string") return { ok: false, status: 400, error: "agent must be an agent key" };
    const resolved = boardAgentKey(body.agent);
    if (!resolved) return { ok: false, status: 400, error: "unknown agent" };
    agent = resolved;
  }

  let kind: DeskCardKindFilter = "all";
  if (body.kind != null && body.kind !== "") {
    if (typeof body.kind !== "string") return { ok: false, status: 400, error: "kind must be a card kind" };
    const raw = body.kind.trim().toLowerCase();
    if (raw !== "all" && !(DESK_CARD_KINDS as readonly string[]).includes(raw)) {
      return { ok: false, status: 400, error: `kind must be all, ${DESK_CARD_KINDS.join(", ")}` };
    }
    kind = raw as DeskCardKindFilter;
  }

  let query: string | null = null;
  if (body.query != null && body.query !== "") {
    if (typeof body.query !== "string" || body.query.trim().length > 200) {
      return { ok: false, status: 400, error: "query must be at most 200 characters" };
    }
    query = body.query.trim() || null;
  }

  let cardIds: string[] | null = null;
  if (body.cardIds != null) {
    if (!Array.isArray(body.cardIds)) return { ok: false, status: 400, error: "cardIds must be an array of card ids" };
    if (body.cardIds.length > DESK_APPROVE_ALL_LIMIT) {
      return { ok: false, status: 400, error: `at most ${DESK_APPROVE_ALL_LIMIT} cardIds per approve-all` };
    }
    const ids: string[] = [];
    for (const entry of body.cardIds) {
      if (typeof entry !== "string" || !entry.trim() || entry.trim().length > 200) {
        return { ok: false, status: 400, error: "cardIds must be an array of card ids" };
      }
      ids.push(entry.trim());
    }
    cardIds = [...new Set(ids)];
  }

  let note: string | null = null;
  if (body.note != null && body.note !== "") {
    if (typeof body.note !== "string" || body.note.trim().length > 2_000) {
      return { ok: false, status: 400, error: "note must be at most 2000 characters" };
    }
    note = body.note.trim();
  }

  return { ok: true, value: { agent, kind, query, cardIds, note } };
}

/** The recorded text for an action; note appended, never replacing the verb. */
export function deskActionMessage(action: DeskAction, note: string | null): string {
  const base = {
    done: "Done — marking this handled.",
    approve: "Approved — go ahead.",
    reject: "Not approved — please don't do that; park it and tell me the alternatives.",
    unblock: "Unblocked — this can move again.",
    submit: "Submitted for review.",
  }[action];
  return note ? `${base}\n\n${note}` : base;
}

// ---- undo descriptor --------------------------------------------------------

export type DeskUndoStep =
  | { kind: "ticket-status"; key: string; from: string; to: string }
  | { kind: "ticket-blocked-by"; key: string; from: string[]; to: string[] }
  | { kind: "ticket-blocked-flag"; key: string; from: boolean; to: boolean }
  | { kind: "ticket-labels"; key: string; from: string[]; to: string[] }
  | { kind: "comment"; commentId: string; ticketKey: string | null }
  | { kind: "board-reply"; postId: string }
  | { kind: "correction"; to: string; ticketRef: string | null; channel: "ping" | "dialog"; message: string }
  | { kind: "inbox-state"; channel: "ping" | "board"; id: string; read: boolean; archived: boolean }
  | { kind: "ticket-created"; key: string }
  | { kind: "ticket-deleted"; key: string };

export interface DeskUndo {
  v: 1;
  /** Action being undone (or "quick-submit"). */
  action: string;
  actor: string;
  at: string;
  expiresAt: string;
  steps: DeskUndoStep[];
}

export const DESK_UNDO_WINDOW_MS = 24 * 3_600_000;

export function makeDeskUndo(action: string, actor: string, steps: DeskUndoStep[], now = new Date()): DeskUndo {
  return {
    v: 1,
    action,
    actor,
    at: now.toISOString(),
    expiresAt: new Date(now.getTime() + DESK_UNDO_WINDOW_MS).toISOString(),
    steps,
  };
}

const UNDO_STEP_KINDS = [
  "ticket-status",
  "ticket-blocked-by",
  "ticket-blocked-flag",
  "ticket-labels",
  "comment",
  "board-reply",
  "correction",
  "inbox-state",
  "ticket-created",
  "ticket-deleted",
] as const;

function parseUndoStep(raw: unknown): DeskUndoStep | null {
  if (!isRecord(raw) || typeof raw.kind !== "string") return null;
  if (!(UNDO_STEP_KINDS as readonly string[]).includes(raw.kind)) return null;
  const str = (value: unknown, max = 300): string | null =>
    typeof value === "string" && value.trim() && value.trim().length <= max ? value.trim() : null;
  const refs = (value: unknown): string[] | null =>
    Array.isArray(value) && value.length <= 50 && value.every((entry) => str(entry) != null)
      ? value.map((entry) => (entry as string).trim())
      : null;
  switch (raw.kind) {
    case "ticket-status": {
      const key = str(raw.key);
      const from = str(raw.from, 40);
      const to = str(raw.to, 40);
      return key && from && to ? { kind: "ticket-status", key, from, to } : null;
    }
    case "ticket-blocked-by": {
      const key = str(raw.key);
      const from = refs(raw.from);
      const to = refs(raw.to);
      return key && from && to ? { kind: "ticket-blocked-by", key, from, to } : null;
    }
    case "ticket-labels": {
      const key = str(raw.key);
      const from = refs(raw.from);
      const to = refs(raw.to);
      return key && from && to ? { kind: "ticket-labels", key, from, to } : null;
    }
    case "ticket-blocked-flag": {
      const key = str(raw.key);
      return key && typeof raw.from === "boolean" && typeof raw.to === "boolean"
        ? { kind: "ticket-blocked-flag", key, from: raw.from, to: raw.to }
        : null;
    }
    case "comment": {
      const commentId = str(raw.commentId);
      const ticketKey = raw.ticketKey == null ? null : str(raw.ticketKey);
      return commentId ? { kind: "comment", commentId, ticketKey } : null;
    }
    case "board-reply": {
      const postId = str(raw.postId);
      return postId ? { kind: "board-reply", postId } : null;
    }
    case "correction": {
      const to = boardAgentKey(str(raw.to, 60));
      const message = str(raw.message, 2_000);
      const ticketRef = raw.ticketRef == null ? null : str(raw.ticketRef);
      const channel = raw.channel === "ping" || raw.channel === "dialog" ? raw.channel : null;
      return to && message && channel ? { kind: "correction", to, ticketRef, channel, message } : null;
    }
    case "inbox-state": {
      const id = str(raw.id, 128);
      const channel = raw.channel === "ping" || raw.channel === "board" ? raw.channel : null;
      return id && channel && typeof raw.read === "boolean" && typeof raw.archived === "boolean"
        ? { kind: "inbox-state", channel, id, read: raw.read, archived: raw.archived }
        : null;
    }
    case "ticket-created":
    case "ticket-deleted": {
      const key = str(raw.key);
      return key ? { kind: raw.kind, key } : null;
    }
    default:
      return null;
  }
}

/**
 * Parse `{ undo: <descriptor from the action response> }` (the bare
 * descriptor is accepted too). Expiry and actor binding are checked by
 * the Worker against the authenticated agent.
 */
export function parseDeskUndo(body: unknown, now = new Date()): DeskResult<DeskUndo> {
  const raw = isRecord(body) && isRecord(body.undo) ? body.undo : body;
  if (!isRecord(raw)) return { ok: false, status: 400, error: "undo descriptor is required" };
  if (raw.v !== 1) return { ok: false, status: 400, error: "unsupported undo descriptor version" };
  const action = typeof raw.action === "string" && raw.action.trim() ? raw.action.trim().slice(0, 40) : null;
  const actor = boardAgentKey(typeof raw.actor === "string" ? raw.actor : null);
  const at = typeof raw.at === "string" && !Number.isNaN(Date.parse(raw.at)) ? raw.at : null;
  const expiresAt = typeof raw.expiresAt === "string" && !Number.isNaN(Date.parse(raw.expiresAt)) ? raw.expiresAt : null;
  if (!action || !actor || !at || !expiresAt) {
    return { ok: false, status: 400, error: "undo descriptor is incomplete" };
  }
  if (Date.parse(expiresAt) <= now.getTime()) {
    return { ok: false, status: 400, error: "undo window has expired" };
  }
  if (!Array.isArray(raw.steps) || raw.steps.length > 10) {
    return { ok: false, status: 400, error: "undo descriptor steps are invalid" };
  }
  const steps: DeskUndoStep[] = [];
  for (const entry of raw.steps) {
    const step = parseUndoStep(entry);
    if (!step) return { ok: false, status: 400, error: "undo descriptor has an invalid step" };
    steps.push(step);
  }
  return { ok: true, value: { v: 1, action, actor, at, expiresAt, steps } };
}

// ---- quick submit -----------------------------------------------------------

export interface QuickSubmit {
  title: string;
  body: string | null;
  /** Assignee; defaults: muse when Humza submits, else the caller. */
  agent: string;
  project: string | null;
  type: string;
  priority: string | number | null;
  labels: string[];
}

/**
 * Title-only ticket submit for the desk: everything else has a human
 * default (type task, status todo in the Worker, assignee muse for
 * Humza so the ticket lands in an agent's queue, not back on his desk).
 * Full validation still runs through parseTicketCreate in the Worker.
 */
export function parseQuickSubmit(body: unknown, caller: string): DeskResult<QuickSubmit> {
  if (!isRecord(body)) return { ok: false, status: 400, error: "body must be an object" };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 200) {
    return { ok: false, status: 400, error: "title is required (at most 200 characters)" };
  }
  let text: string | null = null;
  const bodyRaw = body.body ?? body.note;
  if (bodyRaw != null && bodyRaw !== "") {
    if (typeof bodyRaw !== "string" || bodyRaw.length > 20_000) {
      return { ok: false, status: 400, error: "body must be at most 20000 characters" };
    }
    text = bodyRaw.trim() || null;
  }
  const callerKey = canonicalAgentKey(caller) ?? caller;
  let agent = callerKey === "humza" ? "muse" : callerKey;
  const agentRaw = body.agent ?? body.assignee;
  if (agentRaw != null && agentRaw !== "") {
    const parsed = boardAgentKey(typeof agentRaw === "string" ? agentRaw : null);
    if (!parsed) return { ok: false, status: 400, error: "unknown agent" };
    agent = parsed;
  }
  const project = typeof body.project === "string" && body.project.trim() ? body.project.trim().slice(0, 120) : null;
  const type = typeof body.type === "string" && body.type.trim() ? body.type.trim() : "task";
  const priority = typeof body.priority === "string" || typeof body.priority === "number" ? body.priority : null;
  const labels = Array.isArray(body.labels)
    ? body.labels
        .filter((label): label is string => typeof label === "string" && Boolean(label.trim()))
        .map((label) => label.trim())
        .slice(0, 12)
    : [];
  return { ok: true, value: { title, body: text, agent, project, type, priority, labels } };
}

// ---- decision cards ---------------------------------------------------------

export interface DeskCardTicket {
  ref: string;
  title: string | null;
  status: string | null;
  agent: string | null;
  projectName: string | null;
  blocked: boolean;
  blockedBy: { key: string; title: string | null; agent: string | null }[];
  blocks: { key: string; title: string | null; agent: string | null }[];
  pullRequests: { key: string | null; title: string | null; url: string | null; ciStatus: string | null }[];
  href: string;
}

export interface DeskCardAction {
  action: DeskAction;
  label: string;
  primary: boolean;
  /** POST this verbatim to /api/desk/actions (add note/blocker if wanted). */
  target: DeskActionTarget;
}

export interface DecisionCard {
  id: string;
  kind: "decision" | "blocked" | "review" | "mention" | "message";
  title: string;
  /** One readable sentence: what this is. */
  summary: string;
  /** Why it is on your desk. */
  why: string;
  from: string | null;
  fromLabel: string | null;
  projectName: string | null;
  priority: string | number | null;
  createdAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  href: string;
  ticket: DeskCardTicket | null;
  recommendedAction: DeskAction | null;
  actions: DeskCardAction[];
  /** Source item ids merged into this card (dedupe proof for the UI). */
  sources: string[];
}

export interface DecisionCardInput {
  id: string;
  kind: DecisionCard["kind"];
  title: string;
  summary: string | null;
  why: string;
  from: string | null;
  projectName: string | null;
  priority: string | number | null;
  createdAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  href: string;
  ticket: DeskCardTicket | null;
  target: DeskActionTarget;
  /** Explicit action order; defaults are derived from kind + ticket state. */
  actions?: DeskAction[];
}

function defaultCardActions(input: DecisionCardInput): DeskAction[] {
  if (input.actions?.length) return input.actions;
  const native = input.ticket ? classifyTicketRef(input.ticket.ref).kind === "native" : false;
  switch (input.kind) {
    case "blocked":
      // Your ticket blocks others: finishing it is the unblock. A ticket
      // blocked *by* others gets Unblock (clear the relation / record it).
      // A blocked ping/board item with no ticket attached has nothing to
      // unblock — offering it made the server 400 and the card bounce back.
      if (!input.ticket) return ["approve", "done"];
      return input.ticket.blocks.length > 0 && !input.ticket.blocked ? ["done", "approve"] : ["unblock", "approve", "done"];
    case "review":
      return ["approve", "reject", "done"];
    case "decision":
      return native ? ["approve", "reject", "done", "submit"] : ["approve", "reject", "done"];
    case "mention":
    case "message":
      return input.ticket ? ["approve", "reject", "done"] : ["done", "approve", "reject"];
  }
}

/**
 * Assemble decision cards, deduping by ticket ref: the same ticket
 * arriving as an owner ticket, a ping and a blocker becomes ONE card
 * with every source listed, the richest summary and the union target
 * (ping/board ids kept so one tap also clears the inbox item).
 */
export function buildDecisionCards(inputs: readonly DecisionCardInput[]): DecisionCard[] {
  const byKey = new Map<string, DecisionCardInput & { sources: string[] }>();
  const order: string[] = [];
  for (const input of inputs) {
    const ref = input.ticket?.ref ?? input.target.ticketRef;
    const key = ref ? `ticket:${classifyTicketRef(ref).key ?? ref}` : `item:${input.id}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...input, sources: [input.id] });
      order.push(key);
      continue;
    }
    existing.sources.push(input.id);
    // Keep the most decision-like kind and the longest summary; fill gaps.
    const rank = { decision: 0, blocked: 1, review: 2, mention: 3, message: 4 } as const;
    if (rank[input.kind] < rank[existing.kind]) existing.kind = input.kind;
    if ((input.summary?.length ?? 0) > (existing.summary?.length ?? 0)) existing.summary = input.summary;
    if (!existing.ticket && input.ticket) existing.ticket = input.ticket;
    if (!existing.from && input.from) existing.from = input.from;
    if (!existing.projectName && input.projectName) existing.projectName = input.projectName;
    if (existing.priority == null && input.priority != null) existing.priority = input.priority;
    if (!existing.dueDate && input.dueDate) existing.dueDate = input.dueDate;
    existing.target = {
      channel: existing.target.channel ?? input.target.channel,
      ticketRef: existing.target.ticketRef ?? input.target.ticketRef,
      pingId: existing.target.pingId ?? input.target.pingId,
      boardId: existing.target.boardId ?? input.target.boardId,
    };
    if (!existing.actions?.length && input.actions?.length) existing.actions = input.actions;
  }
  return order.map((key) => {
    const input = byKey.get(key)!;
    const actions = defaultCardActions(input).map((action, index) => ({
      action,
      label: DESK_ACTION_LABELS[action],
      primary: index === 0,
      target: input.target,
    }));
    const from = input.from ? (canonicalAgentKey(input.from) ?? input.from) : null;
    return {
      id: key,
      kind: input.kind,
      title: input.title,
      summary: input.summary ?? input.title,
      why: input.why,
      from,
      fromLabel: from ? (agentIdentity(from)?.nickname ?? from) : null,
      projectName: input.projectName ?? input.ticket?.projectName ?? null,
      priority: input.priority,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
      dueDate: input.dueDate,
      href: input.href,
      ticket: input.ticket,
      recommendedAction: actions[0]?.action ?? null,
      actions,
      sources: input.sources,
    };
  });
}

/** Case-insensitive search across everything a decision card shows. */
export function filterDecisionCards(
  cards: readonly DecisionCard[],
  query: string,
  kind: DeskCardKindFilter = "all",
): DecisionCard[] {
  const needle = query.trim().toLowerCase();
  return cards.filter((card) => {
    if (kind !== "all" && card.kind !== kind) return false;
    if (!needle) return true;
    const haystack = [
      card.title,
      card.summary,
      card.why,
      card.fromLabel ?? "",
      card.from ?? "",
      card.projectName ?? "",
      card.ticket?.ref ?? "",
      card.ticket?.title ?? "",
      ...(card.ticket?.blockedBy.map((ref) => `${ref.key} ${ref.title ?? ""}`) ?? []),
      ...(card.ticket?.blocks.map((ref) => `${ref.key} ${ref.title ?? ""}`) ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return needle.split(/\s+/).every((word) => haystack.includes(word));
  });
}

export function cardApproveAction(card: DecisionCard): DeskCardAction | null {
  return card.actions.find((entry) => entry.action === "approve") ?? null;
}

export interface ApproveAllSelection {
  selected: DecisionCard[];
  remaining: DecisionCard[];
  missingIds: string[];
  skipped: DecisionCard[];
}

/**
 * Cards approve-all will act on: pending desk cards that offer Approve,
 * after the same kind/search filters as the UI, optionally narrowed to
 * `cardIds`. Caps at DESK_APPROVE_ALL_LIMIT and reports the rest.
 */
export function selectApproveAllCards(
  cards: readonly DecisionCard[],
  request: Pick<DeskApproveAllRequest, "kind" | "query" | "cardIds">,
): ApproveAllSelection {
  const filtered = filterDecisionCards(cards, request.query ?? "", request.kind);
  const byId = new Map(filtered.map((card) => [card.id, card]));
  const missingIds: string[] = [];
  let pool = filtered;
  if (request.cardIds) {
    pool = [];
    for (const id of request.cardIds) {
      const card = byId.get(id);
      if (!card) missingIds.push(id);
      else pool.push(card);
    }
  }
  const skipped: DecisionCard[] = [];
  const approvable: DecisionCard[] = [];
  for (const card of pool) {
    if (cardApproveAction(card)) approvable.push(card);
    else skipped.push(card);
  }
  return {
    selected: approvable.slice(0, DESK_APPROVE_ALL_LIMIT),
    remaining: approvable.slice(DESK_APPROVE_ALL_LIMIT),
    missingIds,
    skipped,
  };
}

// ---- readable grouped updates ----------------------------------------------

export interface DeskUpdateInput {
  id: string;
  type: string;
  action: string;
  key: string | null;
  title: string | null;
  status: string | null;
  agent: string | null;
  projectId: string | null;
  projectName?: string | null;
  changedAt: string;
  url: string | null;
  fetch: string | null;
  extra?: Record<string, unknown>;
}

export interface DeskUpdate {
  id: string;
  /** Readable sentence, e.g. "Turtwig moved PRJ-983 to In Review". */
  text: string;
  type: string;
  action: string;
  key: string | null;
  title: string | null;
  status: string | null;
  agent: string | null;
  agentLabel: string | null;
  projectId: string | null;
  projectName: string | null;
  changedAt: string;
  href: string | null;
  /** Earlier changes to the same entity collapsed into this one. */
  collapsed: number;
}

export interface DeskUpdateGroup {
  /** Day (YYYY-MM-DD), project name or agent key, per groupBy. */
  key: string;
  label: string;
  count: number;
  updates: DeskUpdate[];
}

export type DeskUpdatesGroupBy = "day" | "project" | "agent";

export interface DeskUpdatesQuery {
  agent: string;
  days: number;
  limit: number;
  groupBy: DeskUpdatesGroupBy;
  scope: "workspace" | "mine";
  tz: string;
}

export function parseDeskUpdatesQuery(query: {
  agent?: string | null;
  days?: string | null;
  limit?: string | null;
  groupBy?: string | null;
  scope?: string | null;
  tz?: string | null;
}): DeskResult<DeskUpdatesQuery> {
  const agent = canonicalAgentKey(query.agent?.trim() || "humza");
  if (!agent) return { ok: false, status: 400, error: "unknown agent" };
  const daysRaw = query.days?.trim() ?? "";
  const days = daysRaw ? Number(daysRaw) : 7;
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    return { ok: false, status: 400, error: "days must be 1-90" };
  }
  const limitRaw = query.limit?.trim() ?? "";
  const limit = limitRaw ? Number(limitRaw) : 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    return { ok: false, status: 400, error: "limit must be 1-200" };
  }
  const groupByRaw = query.groupBy?.trim() || "day";
  if (!["day", "project", "agent"].includes(groupByRaw)) {
    return { ok: false, status: 400, error: "groupBy must be day, project or agent" };
  }
  const scopeRaw = query.scope?.trim() || "workspace";
  if (!["workspace", "mine"].includes(scopeRaw)) {
    return { ok: false, status: 400, error: "scope must be workspace or mine" };
  }
  const tz = query.tz?.trim() || "Europe/London";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
  } catch {
    return { ok: false, status: 400, error: "invalid tz" };
  }
  return {
    ok: true,
    value: { agent, days, limit, groupBy: groupByRaw as DeskUpdatesGroupBy, scope: scopeRaw as "workspace" | "mine", tz },
  };
}

const STATUS_LABELS: Record<string, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
  cancelled: "Cancelled",
};

function agentName(agent: string | null): string {
  if (!agent) return "Someone";
  const key = canonicalAgentKey(agent) ?? agent;
  return agentIdentity(key)?.nickname ?? key;
}

/** One readable sentence for a change-feed item. */
export function describeDeskUpdate(item: DeskUpdateInput): string {
  const who = agentName(item.agent);
  const ref = item.key ?? "";
  const title = item.title ? ` “${item.title.length > 90 ? `${item.title.slice(0, 89)}…` : item.title}”` : "";
  const status = item.status ? (STATUS_LABELS[item.status] ?? item.status) : null;
  switch (item.type) {
    case "tickets":
    case "issues": {
      if (item.action === "created") return `${who} created ${ref}${title}`.trim();
      if (item.action === "deleted") return `${who} deleted ${ref}${title}`.trim();
      if (status === "Done") return `${who} finished ${ref}${title}`.trim();
      return status ? `${who} moved ${ref}${title} to ${status}`.trim() : `${who} updated ${ref}${title}`.trim();
    }
    case "comments":
      return `${who} commented on ${ref}${title}`.trim();
    case "board":
      return `${who} posted${title || " an update"} to the board`;
    case "pings": {
      const sender = typeof item.extra?.sender === "string" ? agentName(item.extra.sender) : who;
      return `${sender} pinged ${agentName(item.agent)}${ref ? ` about ${ref}` : ""}`;
    }
    default:
      return `${who} updated ${ref}${title}`.trim();
  }
}

function dayKey(iso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function dayLabel(key: string, tz: string, now: Date): string {
  const today = dayKey(now.toISOString(), tz);
  const yesterday = dayKey(new Date(now.getTime() - 86_400_000).toISOString(), tz);
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${key}T12:00:00Z`));
}

/**
 * Dedupe + group change items into a readable feed: newest first,
 * repeated changes to the same entity collapsed to the latest (with a
 * `collapsed` count), groups in first-seen (newest) order.
 */
export function groupDeskUpdates(
  items: readonly DeskUpdateInput[],
  options: { groupBy: DeskUpdatesGroupBy; tz?: string; limit?: number; now?: Date },
): { groups: DeskUpdateGroup[]; total: number; collapsed: number } {
  const tz = options.tz ?? "Europe/London";
  const now = options.now ?? new Date();
  const sorted = [...items]
    .filter((item) => !Number.isNaN(Date.parse(item.changedAt)))
    .sort((a, b) => b.changedAt.localeCompare(a.changedAt) || b.id.localeCompare(a.id));
  const seen = new Map<string, DeskUpdate>();
  let collapsed = 0;
  for (const item of sorted) {
    const entity = `${item.type}:${item.key ?? item.id}`;
    const existing = seen.get(entity);
    if (existing) {
      existing.collapsed += 1;
      collapsed += 1;
      continue;
    }
    const agent = item.agent ? (canonicalAgentKey(item.agent) ?? item.agent) : null;
    seen.set(entity, {
      id: item.id,
      text: describeDeskUpdate(item),
      type: item.type,
      action: item.action,
      key: item.key,
      title: item.title,
      status: item.status,
      agent,
      agentLabel: agent ? agentName(agent) : null,
      projectId: item.projectId,
      projectName: item.projectName ?? null,
      changedAt: item.changedAt,
      href: item.key && /^(PRJ-\d+|[A-Z][A-Z0-9]*-\d+)$/.test(item.key) ? `/issues/${encodeURIComponent(item.key)}` : item.url,
      collapsed: 0,
    });
  }
  const updates = [...seen.values()].slice(0, options.limit ?? 50);
  const groups: DeskUpdateGroup[] = [];
  const byGroup = new Map<string, DeskUpdateGroup>();
  for (const update of updates) {
    let key: string;
    let label: string;
    if (options.groupBy === "project") {
      key = update.projectName ?? update.projectId ?? "No project";
      label = key;
    } else if (options.groupBy === "agent") {
      key = update.agent ?? "unknown";
      label = update.agentLabel ?? "Unknown";
    } else {
      key = dayKey(update.changedAt, tz);
      label = dayLabel(key, tz, now);
    }
    let group = byGroup.get(key);
    if (!group) {
      group = { key, label, count: 0, updates: [] };
      byGroup.set(key, group);
      groups.push(group);
    }
    group.updates.push(update);
    group.count = group.updates.length;
  }
  return { groups, total: updates.length, collapsed };
}

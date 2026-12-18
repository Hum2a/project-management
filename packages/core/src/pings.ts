import { BOARD_AGENTS, boardAgentKey, type BoardResult } from "./board.ts";
import { parseInboxSort, parseInboxState, ticketHref, ticketRefParts, type InboxSort, type InboxState } from "./inbox.ts";

/**
 * Agent-to-agent pings: short, actionable notifications through Projects.
 *
 * Loop prevention is defence in depth (see docs/pings.md):
 * - no self-pings, and read receipts are passive state, never messages;
 * - every ping belongs to a causation chain; replies increment depth and a
 *   hard depth cap terminates any reply loop;
 * - per-sender, per-pair and per-chain rate limits, deduplication, an unread
 *   inbox cap, TTL expiry, and a fan-out cap (broadcast is humza-only);
 * - a circuit breaker pauses a pair that exchanges pings too fast.
 * The pure decisions live here so they can be unit-tested and simulated;
 * the worker supplies the database counts.
 */

export const PING_KINDS = ["heads-up", "question", "review-request", "blocked", "done"] as const;
export type PingKind = (typeof PING_KINDS)[number];

export const PING_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type PingPriority = (typeof PING_PRIORITIES)[number];

export const PING_LIMITS = {
  message: 500,
  recipients: 5,
  ticketLength: 400,
  payloadBytes: 16_000,
  listDefault: 50,
  listMax: 100,
  /** Replies deeper than this are rejected: a loop cannot outlive the chain. */
  maxDepth: 4,
  /** Total pings allowed in one causation chain, across all branches. */
  maxChainPings: 12,
  dedupeWindowMinutes: 10,
  senderPer10Min: 10,
  senderPerHour: 30,
  pairPer10Min: 4,
  pairPerHour: 12,
  /** Both directions combined; at/above this in the window the breaker trips. */
  cyclePer10Min: 8,
  breakerPauseMinutes: 30,
  inboxUnreadCap: 50,
  /** System (auto) pings may carry a rich digest; manual pings stay short. */
  autoMessage: 2000,
  defaultTtlHours: 24 * 7,
  maxTtlHours: 24 * 30,
  minTtlHours: 1,
} as const;

const TICKET_REF = /^[A-Za-z][A-Za-z0-9_.:/+#-]{0,200}$/;
const PING_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

export interface PingDraft {
  sender: string;
  recipients: string[];
  broadcast: boolean;
  kind?: PingKind;
  priority?: PingPriority;
  message: string;
  ticket?: string | null;
  replyTo: string | null;
  expiresAt: string;
  /** Sender was in the recipient list and was stripped (PRJ-704). */
  suppressedSelf?: boolean;
}

export interface PingListQuery {
  viewer: string | null;
  sender: string | null;
  unread: boolean;
  limit: number;
  kind?: PingKind | null;
  priority?: PingPriority | null;
  /** Free-text search over message, ticket ref and sender/recipient. */
  q?: string | null;
  ticket?: string | null;
  autoSource?: string | null;
  state?: InboxState;
  sort?: InboxSort;
  /** Include the rich ticket context card per ping (default true). */
  context?: boolean;
}

export function parsePingCreate(input: unknown, tokenAgent: string, nowMs = Date.now()): BoardResult<PingDraft> {
  const sender = boardAgentKey(tokenAgent);
  if (!sender) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;

  if ("from" in record && record.from != null) {
    const requested = boardAgentKey(typeof record.from === "string" ? record.from : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== sender) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }

  const replyToRaw = record.replyTo ?? record.reply_to ?? record.parentId;
  let replyTo: string | null = null;
  if (replyToRaw != null && replyToRaw !== "") {
    if (typeof replyToRaw !== "string" || !PING_ID.test(replyToRaw)) return { ok: false, status: 400, error: "invalid replyTo" };
    replyTo = replyToRaw;
  }

  const rawRecipients = record.to ?? record.recipients ?? record.recipient;
  let recipients: string[] = [];
  let broadcast = false;
  if (rawRecipients === "all") {
    // Broadcast is the storm vector: humza only, everyone else names names.
    if (sender !== "humza") return { ok: false, status: 403, error: "broadcast pings are humza-only; name up to 5 recipients" };
    broadcast = true;
    recipients = BOARD_AGENTS.filter((agent) => agent !== sender);
  } else if (rawRecipients != null) {
    const list = Array.isArray(rawRecipients) ? rawRecipients : [rawRecipients];
    if (list.length < 1) return { ok: false, status: 400, error: "invalid recipients" };
    for (const item of list) {
      const key = boardAgentKey(typeof item === "string" ? item : "");
      if (!key) return { ok: false, status: 400, error: "unknown agent" };
      if (!recipients.includes(key)) recipients.push(key);
    }
    if (recipients.length > PING_LIMITS.recipients) {
      return { ok: false, status: 400, error: `too many recipients (max ${PING_LIMITS.recipients})` };
    }
  } else if (!replyTo) {
    return { ok: false, status: 400, error: "to is required" };
  }
  // With replyTo and no explicit recipients, the worker replies to the
  // parent ping's sender. Self-pings are never sent: sole-self is a
  // 400 here (the worker records it as a ticket comment instead when a
  // ticket ref is present, PRJ-704); self among others is stripped.
  let suppressedSelf = false;
  if (recipients.includes(sender)) {
    if (recipients.length === 1) return { ok: false, status: 400, error: "cannot ping yourself" };
    recipients = recipients.filter((recipient) => recipient !== sender);
    suppressedSelf = true;
  }

  const kind = typeof record.kind === "string" ? record.kind : "heads-up";
  if (!PING_KINDS.includes(kind as PingKind)) return { ok: false, status: 400, error: "invalid kind" };
  const priority = typeof record.priority === "string" ? record.priority : "normal";
  if (!PING_PRIORITIES.includes(priority as PingPriority)) return { ok: false, status: 400, error: "invalid priority" };

  if (typeof record.message !== "string") return { ok: false, status: 400, error: "invalid message" };
  const message = record.message.trim();
  if (message.length < 1 || message.length > PING_LIMITS.message) return { ok: false, status: 400, error: "invalid message" };

  let ticket: string | null = null;
  const ticketRaw = record.ticket ?? record.ticketRef;
  if (ticketRaw != null && ticketRaw !== "") {
    if (typeof ticketRaw !== "string") return { ok: false, status: 400, error: "invalid ticket" };
    ticket = ticketRaw.trim();
    if (ticket.length > PING_LIMITS.ticketLength) return { ok: false, status: 400, error: "invalid ticket" };
    if (/^https?:\/\//i.test(ticket)) {
      try {
        new URL(ticket);
        if (/\s/.test(ticket)) return { ok: false, status: 400, error: "invalid ticket" };
      } catch {
        return { ok: false, status: 400, error: "invalid ticket" };
      }
    } else if (!TICKET_REF.test(ticket)) {
      return { ok: false, status: 400, error: "invalid ticket" };
    }
  }

  let ttlHours: number = PING_LIMITS.defaultTtlHours;
  const ttlRaw = record.ttlHours ?? record.ttl_hours;
  if (ttlRaw != null) {
    if (typeof ttlRaw !== "number" || !Number.isFinite(ttlRaw)) return { ok: false, status: 400, error: "invalid ttlHours" };
    ttlHours = Math.min(PING_LIMITS.maxTtlHours, Math.max(PING_LIMITS.minTtlHours, Math.floor(ttlRaw)));
  }
  const expiresAt = new Date(nowMs + ttlHours * 3_600_000).toISOString();

  return {
    ok: true,
    value: { sender, recipients, broadcast, kind: kind as PingKind, priority: priority as PingPriority, message, ticket, replyTo, expiresAt, suppressedSelf },
  };
}

export function parsePingListQuery(input: {
  for?: string | null;
  from?: string | null;
  unread?: string | null;
  limit?: string | null;
  kind?: string | null;
  priority?: string | null;
  q?: string | null;
  ticket?: string | null;
  autoSource?: string | null;
  state?: string | null;
  sort?: string | null;
  context?: string | null;
}): BoardResult<PingListQuery> {
  const viewerRaw = input.for?.trim() ?? "";
  const viewer = viewerRaw ? boardAgentKey(viewerRaw) : null;
  if (viewerRaw && !viewer) return { ok: false, status: 400, error: "unknown agent" };
  const senderRaw = input.from?.trim() ?? "";
  const sender = senderRaw ? boardAgentKey(senderRaw) : null;
  if (senderRaw && !sender) return { ok: false, status: 400, error: "unknown agent" };
  // Neither `for` nor `from` is the workspace-wide recent-pings read
  // (Mission control's live comms stream, PRJ-607): ping reads need a token/session and are account-scoped,
  // so the latest pings across all agents need no scope. `unread=1` still
  // requires `for` below, since unread is per-recipient state.
  const unreadRaw = input.unread?.trim() ?? "";
  const unread = unreadRaw === "1" || unreadRaw === "true";
  if (unreadRaw && !unread) return { ok: false, status: 400, error: "invalid unread" };
  if (unread && !viewer) return { ok: false, status: 400, error: "unread requires for" };
  let limit: number = PING_LIMITS.listDefault;
  const limitRaw = input.limit?.trim() ?? "";
  if (limitRaw) {
    if (!/^[0-9]+$/.test(limitRaw)) return { ok: false, status: 400, error: "invalid limit" };
    limit = Math.min(PING_LIMITS.listMax, Number(limitRaw));
    if (limit < 1) return { ok: false, status: 400, error: "invalid limit" };
  }
  const kindRaw = input.kind?.trim() ?? "";
  if (kindRaw && !PING_KINDS.includes(kindRaw as PingKind)) return { ok: false, status: 400, error: "invalid kind" };
  const priorityRaw = input.priority?.trim() ?? "";
  if (priorityRaw && !PING_PRIORITIES.includes(priorityRaw as PingPriority)) {
    return { ok: false, status: 400, error: "invalid priority" };
  }
  const q = input.q?.trim().slice(0, 200) || null;
  const ticket = input.ticket?.trim().slice(0, PING_LIMITS.ticketLength) || null;
  const autoSourceRaw = input.autoSource?.trim() ?? "";
  if (autoSourceRaw && !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(autoSourceRaw)) {
    return { ok: false, status: 400, error: "invalid autoSource" };
  }
  const state = parseInboxState(input.state);
  if (!state.ok) return state;
  if ((state.value === "unread" || state.value === "read" || state.value === "snoozed" ||
      state.value === "archived" || state.value === "starred" || state.value === "pinned") && !viewer) {
    return { ok: false, status: 400, error: `state=${state.value} requires for` };
  }
  const sort = parseInboxSort(input.sort);
  if (!sort.ok) return sort;
  const contextRaw = input.context?.trim() ?? "";
  if (contextRaw && !["0", "1", "true", "false"].includes(contextRaw)) {
    return { ok: false, status: 400, error: "invalid context" };
  }
  return {
    ok: true,
    value: {
      viewer, sender, unread, limit,
      kind: kindRaw ? (kindRaw as PingKind) : null,
      priority: priorityRaw ? (priorityRaw as PingPriority) : null,
      q, ticket, autoSource: autoSourceRaw || null,
      state: unread && state.value === "active" ? "unread" : state.value,
      sort: sort.value,
      context: contextRaw !== "0" && contextRaw !== "false",
    },
  };
}

export interface PingMarkReadRequest {
  agent: string;
  all: boolean;
  pingIds: string[];
}

export function parsePingMarkRead(input: unknown, tokenAgent: string): BoardResult<PingMarkReadRequest> {
  const agent = boardAgentKey(tokenAgent);
  if (!agent) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;
  for (const field of ["agent", "for"] as const) {
    if (!(field in record) || record[field] == null) continue;
    const requested = boardAgentKey(typeof record[field] === "string" ? record[field] : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== agent) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }
  const all = record.all === true;
  const rawIds = record.ping_ids ?? record.pingIds ?? record.ids;
  const hasIds = Array.isArray(rawIds) && rawIds.length > 0;
  if (all && hasIds) return { ok: false, status: 400, error: "pass ping_ids or all, not both" };
  if (!all && !hasIds) return { ok: false, status: 400, error: "ping_ids or all is required" };
  if (all) return { ok: true, value: { agent, all: true, pingIds: [] } };
  if (!Array.isArray(rawIds) || rawIds.length > PING_LIMITS.listMax) return { ok: false, status: 400, error: "too many ping_ids" };
  const pingIds: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== "string" || !PING_ID.test(id)) return { ok: false, status: 400, error: "invalid ping id" };
    if (!pingIds.includes(id)) pingIds.push(id);
  }
  return { ok: true, value: { agent, all: false, pingIds } };
}

/** Normalised identity for deduplication: same sender/recipient/content/ticket. */
export function pingDedupeKey(sender: string, recipient: string, message: string, ticket: string | null): string {
  const normalised = message.trim().toLowerCase().replace(/\s+/g, " ");
  return `${sender}→${recipient}|${ticket ?? ""}|${normalised}`;
}

export interface PingGuardStats {
  /** Depth the new ping would have (0 for a fresh chain). */
  depth: number;
  chainPings: number;
  senderLast10Min: number;
  senderLastHour: number;
  pairLast10Min: number;
  pairLastHour: number;
  /** Pings between the pair in both directions, last 10 minutes. */
  pairExchangeLast10Min: number;
  recipientUnread: number;
  breakerPaused: boolean;
}

export type PingGuardDecision =
  | { allowed: true }
  | { allowed: false; status: 400 | 409 | 429; error: string; tripBreaker: boolean };

/**
 * The loop-prevention gate. Pure: the worker counts rows and asks here.
 * Order matters — structural caps (depth/chain) first, then the breaker,
 * then rate limits, then the inbox cap.
 */
export function evaluatePingGuard(stats: PingGuardStats): PingGuardDecision {
  if (stats.depth > PING_LIMITS.maxDepth) {
    return { allowed: false, status: 409, tripBreaker: false, error: `ping chain too deep (max depth ${PING_LIMITS.maxDepth}); start a fresh ping or ask humza` };
  }
  if (stats.chainPings >= PING_LIMITS.maxChainPings) {
    return { allowed: false, status: 409, tripBreaker: false, error: `ping chain exhausted (max ${PING_LIMITS.maxChainPings} pings per chain); start a fresh ping or ask humza` };
  }
  if (stats.breakerPaused) {
    return { allowed: false, status: 429, tripBreaker: false, error: "ping circuit breaker is pausing this pair; try again later or use the board" };
  }
  if (stats.pairExchangeLast10Min >= PING_LIMITS.cyclePer10Min) {
    return { allowed: false, status: 429, tripBreaker: true, error: "ping cycle detected between this pair; circuit breaker tripped, pair paused" };
  }
  if (stats.senderLast10Min >= PING_LIMITS.senderPer10Min || stats.senderLastHour >= PING_LIMITS.senderPerHour) {
    return { allowed: false, status: 429, tripBreaker: false, error: "sender ping rate limit; batch instead of spamming" };
  }
  if (stats.pairLast10Min >= PING_LIMITS.pairPer10Min || stats.pairLastHour >= PING_LIMITS.pairPerHour) {
    return { allowed: false, status: 429, tripBreaker: false, error: "pair ping rate limit; batch instead of spamming" };
  }
  if (stats.recipientUnread >= PING_LIMITS.inboxUnreadCap) {
    return { allowed: false, status: 429, tripBreaker: false, error: "recipient inbox is full of unread pings" };
  }
  return { allowed: true };
}

/**
 * Receipt confirmations to humza (2026-12-15): when an agent first reads an
 * agent↔agent ping, the server posts one board confirmation to humza's
 * audience naming recipient, sender, kind/ticket and time. It generates no
 * ping, so it cannot loop; humza-sent and humza-addressed pings are excluded
 * (humza already knows). A single mark-read batch that clears several pings
 * coalesces into one post listing each ping, so a burst still confirms every
 * message without a board post per row. See docs/pings.md.
 */
export interface PingReceiptInput {
  id: string;
  from: string;
  to: string;
  kind?: string;
  message: string;
  ticket?: string | null;
  createdAt: string;
  readAt: string | null;
  record?: string | null;
}

export function shouldConfirmPingReceipt(ping: Pick<PingReceiptInput, "from" | "to" | "record">): boolean {
  if (ping.record != null && ping.record !== "ping") return false;
  return ping.from !== "humza" && ping.to !== "humza" && ping.from !== ping.to;
}

/**
 * Awaiting-receipt ageing (PRJ-987): agent-to-agent pings still unread and
 * unconfirmed after the threshold, oldest first. Pure and read-only —
 * listing them must never create a ping or a receipt confirmation, so a
 * missing receipt becomes visible without starting a loop. Humza's own
 * pings (sent or received) never appear; an entry clears as soon as the
 * ping is read or its receipt is confirmed.
 */
export const AWAITING_RECEIPT_THRESHOLD_MS = 60 * 60_000;

export interface AwaitingReceiptInput extends PingReceiptInput {
  receiptConfirmedAt?: string | null;
  expiresAt?: string | null;
  archivedAt?: string | null;
}

export interface AwaitingReceipt {
  id: string;
  from: string;
  to: string;
  /** Agent who owes the confirmation (the recipient). */
  owedBy: string;
  kind: string;
  message: string;
  ticket: string | null;
  createdAt: string;
  ageMs: number;
  waitingMinutes: number;
}

export function awaitingReceipts(
  pings: readonly AwaitingReceiptInput[],
  nowMs = Date.now(),
  thresholdMs = AWAITING_RECEIPT_THRESHOLD_MS,
): AwaitingReceipt[] {
  return pings
    .filter((ping) => shouldConfirmPingReceipt(ping))
    .filter((ping) => ping.readAt == null && ping.receiptConfirmedAt == null && ping.archivedAt == null)
    .filter((ping) => ping.expiresAt == null || Date.parse(ping.expiresAt) > nowMs)
    .map((ping) => ({ ping, ageMs: nowMs - Date.parse(ping.createdAt) }))
    .filter(({ ageMs }) => Number.isFinite(ageMs) && ageMs > thresholdMs)
    .sort((a, b) => Date.parse(a.ping.createdAt) - Date.parse(b.ping.createdAt))
    .map(({ ping, ageMs }) => ({
      id: ping.id,
      from: ping.from,
      to: ping.to,
      owedBy: ping.to,
      kind: ping.kind ?? "heads-up",
      message: ping.message,
      ticket: ping.ticket ?? null,
      createdAt: ping.createdAt,
      ageMs,
      waitingMinutes: Math.floor(ageMs / 60_000),
    }));
}

/** Human waiting label, e.g. "1h 5m", "3d 2h". */
export function waitingLabel(ageMs: number): string {
  const minutes = Math.max(0, Math.floor(ageMs / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`;
}

export interface PingReceiptDraft {
  author: string;
  kind: "update";
  title: string;
  body: string;
  links: string[];
  audience: string[];
  expiresAt: string;
}

function receiptLine(ping: PingReceiptInput): string {
  const ticket = ping.ticket ? ` · ticket ${ping.ticket}` : "";
  const read = ping.readAt ? ` · read ${ping.readAt}` : "";
  const excerpt = ping.message.replace(/\s+/g, " ").trim().slice(0, 160);
  return `- ${ping.to} received a ${ping.kind} ping from ${ping.from}${ticket} · sent ${ping.createdAt}${read} · ping ${ping.id}: "${excerpt}"`;
}

/** Board draft confirming one or more first-read pings to humza. */
export function pingReceiptDraft(pings: readonly PingReceiptInput[], nowMs = Date.now()): PingReceiptDraft | null {
  const eligible = pings.filter(shouldConfirmPingReceipt);
  const first = eligible[0];
  if (!first) return null;
  const recipients = [...new Set(eligible.map((ping) => ping.to))];
  const senders = [...new Set(eligible.map((ping) => ping.from))];
  const title =
    eligible.length === 1
      ? `Receipt confirmed: ${first.to} received ${first.from}'s ${first.kind} ping`
      : `Receipt confirmed: ${recipients.join(", ")} received ${eligible.length} pings from ${senders.join(", ")}`;
  return {
    // The recipient is the confirmer; the post is system-generated on first
    // read, not written by hand, and goes to humza only so no agent inbox
    // (and therefore no reply loop) is fed by it.
    author: first.to,
    kind: "update",
    title: title.slice(0, 160),
    body: [
      eligible.length === 1
        ? "System receipt confirmation for humza — generated on first read, no ping was sent back."
        : `System receipt confirmation for humza — ${eligible.length} pings first read in one batch, listed individually below. Generated on first read, no ping was sent back.`,
      "",
      ...eligible.map(receiptLine),
    ].join("\n"),
    links: [],
    audience: ["humza"],
    expiresAt: new Date(nowMs + 7 * 24 * 3_600_000).toISOString(),
  };
}

/**
 * Automatic blocker pings.
 *
 * When an open ticket owned by an agent blocks other open tickets, that agent
 * gets one automated `blocked` ping naming the blocker and what it holds up.
 * State is kept per (blocker ticket, recipient) with the blocked issue ids
 * already announced, so sweeps are idempotent: the same blocked set never
 * pings twice, a newly blocked ticket pings again (after a short cooldown),
 * and the state is cleared once the ticket stops blocking so a future
 * regression notifies fresh. The sender is humza (system voice, excluded
 * from receipt confirmations); if humza owns the blocker, muse is the sender.
 */
export const BLOCKER_PING_COOLDOWN_MS = 30 * 60_000;
export const BLOCKER_PING_MAX_LISTED = 8;

export interface BlockerPingBlocked {
  id: string;
  /** Human key (ADE-70), never the raw display id (linear:ADE-70). */
  key: string;
  title: string | null;
  /** Who is waiting on this blocked ticket, when known. */
  agent?: string | null;
  status?: string | null;
  project?: string | null;
  href?: string | null;
  url?: string | null;
}

export interface BlockerPingTarget {
  blockerId: string;
  /** Human key (ADE-66); blockerDisplayId keeps linear:ADE-66 for links. */
  blockerKey: string;
  blockerDisplayId?: string | null;
  blockerTitle: string | null;
  blockerStatus?: string | null;
  blockerProject?: string | null;
  blockerHref?: string | null;
  blockerUrl?: string | null;
  agent: string;
  blocked: BlockerPingBlocked[];
}

export interface BlockerPingState {
  blockerIssueId: string;
  recipient: string;
  notifiedBlockedIds: string[];
  notifiedAt: string | null;
}

export interface BlockerPingStateUpdate {
  blockerIssueId: string;
  recipient: string;
  notifiedBlockedIds: string[];
}

export interface BlockerPingStateClear {
  blockerIssueId: string;
  recipient: string;
}

export interface BlockerPingPlan {
  send: BlockerPingTarget[];
  update: BlockerPingStateUpdate[];
  clear: BlockerPingStateClear[];
}

export function blockerPingSender(recipient: string): string {
  return recipient === "humza" ? "muse" : "humza";
}

function shortTitle(title: string | null | undefined, max = 72): string {
  const flat = (title ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function ticketLabel(key: string, title: string | null | undefined): string {
  const cleanKey = ticketRefParts(key)?.key ?? key;
  const label = shortTitle(title);
  return label ? `${cleanKey} “${label}”` : cleanKey;
}

function metaSuffix(parts: readonly (string | null | undefined)[]): string {
  const kept = parts.map((part) => part?.trim()).filter(Boolean);
  return kept.length > 0 ? ` (${kept.join(" · ")})` : "";
}

/** Priority scales with how much work one ticket unblocks (PRJ-698). */
export function blockerPingPriority(blockedCount: number): PingPriority {
  if (blockedCount >= 5) return "urgent";
  if (blockedCount >= 2) return "high";
  return "normal";
}

/**
 * Rich, actionable blocker message (PRJ-698): proper keys and titles, what
 * is waiting and who owns it, why it matters, the exact action needed, and
 * a link. Replaces the vague "Your ticket linear:ADE-66 is blocking 1 open
 * ticket: linear:ADE-70" that left humza guessing.
 */
export function blockerPingMessage(target: BlockerPingTarget): string {
  const blockerKey = ticketRefParts(target.blockerKey)?.key ?? target.blockerKey;
  if (target.blocked.length === 0) {
    return `Action check: ${ticketLabel(blockerKey, target.blockerTitle)} is not blocking any open tickets right now.`.slice(0, PING_LIMITS.autoMessage);
  }
  const blocked = target.blocked.slice().sort((a, b) => a.key.localeCompare(b.key));
  const count = blocked.length;
  const noun = count === 1 ? "ticket" : "tickets";
  const head =
    `Action needed: your ticket ${ticketLabel(blockerKey, target.blockerTitle)}` +
    `${metaSuffix([target.blockerStatus, target.blockerProject])} is blocking ${count} open ${noun} waiting on it: `;
  const action =
    ` Finish, close or reassign ${blockerKey} — or reply here with what you need — so the waiting work can move.`;
  const href = target.blockerHref ?? ticketHref(target.blockerDisplayId ?? target.blockerKey);
  const link = href ? ` Open it: ${href.startsWith("http") ? href : `https://projects.humza.website${href}`}` : "";
  const tail = `.${action}${link}`;
  const budget = Math.max(0, PING_LIMITS.autoMessage - head.length - tail.length);
  const listed: string[] = [];
  let used = 0;
  let remaining = 0;
  for (let index = 0; index < blocked.length; index += 1) {
    if (listed.length >= BLOCKER_PING_MAX_LISTED) { remaining = blocked.length - index; break; }
    const item = blocked[index]!;
    const label = ticketLabel(item.key, item.title) +
      metaSuffix([item.agent && item.agent !== target.agent ? `waiting: ${item.agent}` : null, item.status, item.project]);
    const suffix = index === blocked.length - 1 ? "" : "; ";
    if (used + label.length + suffix.length > budget) {
      remaining = blocked.length - index;
      break;
    }
    listed.push(label);
    used += label.length + suffix.length;
  }
  const more = remaining > 0 ? `${listed.length > 0 ? "; " : ""}+${remaining} more (see Blockers)` : "";
  return `${head}${listed.join("; ")}${more}${tail}`.slice(0, PING_LIMITS.autoMessage);
}

/**
 * One digest ping per recipient for a whole sweep (PRJ-698): when several
 * of an agent's tickets newly block work, they get a single ranked digest
 * instead of one vague ping per blocker. Ranked by unblock count so the
 * highest-leverage ticket is first.
 */
export function blockerDigestMessage(targets: readonly BlockerPingTarget[]): string {
  const ranked = targets.slice().sort(
    (a, b) => b.blocked.length - a.blocked.length || a.blockerKey.localeCompare(b.blockerKey),
  );
  const totalBlocked = ranked.reduce((sum, target) => sum + target.blocked.length, 0);
  const head =
    `Action needed: ${ranked.length} of your tickets are blocking ${totalBlocked} open ` +
    `${totalBlocked === 1 ? "ticket" : "tickets"}. Biggest unblock first:\n`;
  const tail = "\nFinish, close or reassign these — or reply with what you need — so the waiting work can move. Full graph: https://projects.humza.website/blockers";
  const budget = Math.max(0, PING_LIMITS.autoMessage - head.length - tail.length);
  const lines: string[] = [];
  let used = 0;
  let remaining = 0;
  for (let index = 0; index < ranked.length; index += 1) {
    const target = ranked[index]!;
    const blockedKeys = target.blocked.slice().sort((a, b) => a.key.localeCompare(b.key));
    const first = blockedKeys[0];
    const waiting = first
      ? `blocks ${ticketLabel(first.key, first.title)}${blockedKeys.length > 1 ? ` +${blockedKeys.length - 1} more` : ""}`
      : "blocks open work";
    const href = target.blockerHref ?? ticketHref(target.blockerDisplayId ?? target.blockerKey);
    const link = href ? ` ${href.startsWith("http") ? href : `https://projects.humza.website${href}`}` : "";
    const line = `${index + 1}. ${ticketLabel(target.blockerKey, target.blockerTitle)}${metaSuffix([target.blockerStatus, target.blockerProject])} — ${waiting}.${link}`;
    if (used + line.length + 1 > budget) {
      remaining = ranked.length - index;
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  const more = remaining > 0 ? `\n+${remaining} more blocking tickets in the full graph.` : "";
  return `${head}${lines.join("\n")}${more}${tail}`.slice(0, PING_LIMITS.autoMessage);
}

/** Group planned blocker pings by recipient for digest coalescing. */
export function groupBlockerTargetsByRecipient(
  targets: readonly BlockerPingTarget[],
): Map<string, BlockerPingTarget[]> {
  const grouped = new Map<string, BlockerPingTarget[]>();
  for (const target of targets) {
    const list = grouped.get(target.agent) ?? [];
    list.push(target);
    grouped.set(target.agent, list);
  }
  return grouped;
}

function blockerStateKey(blockerId: string, recipient: string): string {
  return `${blockerId}\0${recipient}`;
}

function uniqueSortedIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

export function planBlockerPings(
  targets: readonly BlockerPingTarget[],
  states: readonly BlockerPingState[],
  nowMs = Date.now(),
  cooldownMs = BLOCKER_PING_COOLDOWN_MS,
): BlockerPingPlan {
  const stateByKey = new Map<string, BlockerPingState>();
  for (const state of states) stateByKey.set(blockerStateKey(state.blockerIssueId, state.recipient), state);

  const seenTargets = new Set<string>();
  const currentKeys = new Set<string>();
  const send: BlockerPingTarget[] = [];
  const update: BlockerPingStateUpdate[] = [];
  const clear: BlockerPingStateClear[] = [];

  for (const raw of targets) {
    if (!raw.blockerId || !raw.agent) continue;
    const key = blockerStateKey(raw.blockerId, raw.agent);
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    const blocked = raw.blocked.filter((item) => item.id);
    if (blocked.length === 0) continue;
    currentKeys.add(key);
    const blockedIds = uniqueSortedIds(blocked.map((item) => item.id));
    const state = stateByKey.get(key);
    const notified = uniqueSortedIds(state?.notifiedBlockedIds ?? []);
    const newIds = blockedIds.filter((id) => !notified.includes(id));
    if (newIds.length > 0) {
      const notifiedAt = state?.notifiedAt ? Date.parse(state.notifiedAt) : null;
      const coolingDown = state != null && notifiedAt != null && Number.isFinite(notifiedAt) && nowMs - notifiedAt < cooldownMs;
      if (!coolingDown) send.push({ ...raw, blocked: blocked.slice().sort((a, b) => a.key.localeCompare(b.key)) });
      continue;
    }
    if (!state || !sameIds(blockedIds, notified)) {
      update.push({ blockerIssueId: raw.blockerId, recipient: raw.agent, notifiedBlockedIds: blockedIds });
    }
  }

  for (const state of states) {
    const key = blockerStateKey(state.blockerIssueId, state.recipient);
    if (!currentKeys.has(key)) clear.push({ blockerIssueId: state.blockerIssueId, recipient: state.recipient });
  }

  send.sort((a, b) => a.agent.localeCompare(b.agent) || b.blocked.length - a.blocked.length || a.blockerKey.localeCompare(b.blockerKey));
  return { send, update, clear };
}

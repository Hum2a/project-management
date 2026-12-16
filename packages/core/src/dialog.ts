import { boardAgentKey, type BoardResult } from "./board.ts";
import { PING_LIMITS } from "./pings.ts";

/**
 * Bot-to-bot dialog log. This is a record, not a notification: posting here
 * does not enter a ping inbox, count toward ping rate limits, or trip the
 * circuit breaker. The sender is always the authenticated agent.
 */

export const DIALOG_LIMITS = {
  message: 10_000,
  recipients: 20,
  channel: 64,
  externalRef: 200,
  ticketLength: PING_LIMITS.ticketLength,
  payloadBytes: 256_000,
  listDefault: 50,
  listMax: 100,
} as const;

export const DIALOG_DEFAULT_CHANNEL = "direct";

const CHANNEL = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const TICKET_REF = /^[A-Za-z][A-Za-z0-9_.:/+#-]{0,200}$/;
const MESSAGE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const EXTERNAL_REF = /^[^\s]{1,200}$/;

export interface DialogDraft {
  sender: string;
  recipients: string[];
  message: string;
  channel: string;
  ticket: string | null;
  replyTo: string | null;
  threadRef: string | null;
  externalRef: string | null;
  /** Sender was in the recipient list and was stripped (PRJ-704). */
  suppressedSelf?: boolean;
}

export interface DialogListQuery {
  agent: string | null;
  between: [string, string] | null;
  ticket: string | null;
  channel: string | null;
  since: string | null;
  limit: number;
  cursor: string | null;
}

export function parseDialogCreate(input: unknown, tokenAgent: string): BoardResult<DialogDraft> {
  const sender = boardAgentKey(tokenAgent);
  if (!sender) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;

  if ("from" in record && record.from != null) {
    const requested = boardAgentKey(typeof record.from === "string" ? record.from : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== sender) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }

  const rawRecipients = record.to ?? record.recipients ?? record.recipient;
  if (rawRecipients == null) return { ok: false, status: 400, error: "to is required" };
  if (rawRecipients === "all") return { ok: false, status: 400, error: "name recipients" };
  const list = Array.isArray(rawRecipients) ? rawRecipients : [rawRecipients];
  if (list.length < 1) return { ok: false, status: 400, error: "invalid recipients" };
  const recipients: string[] = [];
  for (const item of list) {
    const key = boardAgentKey(typeof item === "string" ? item : "");
    if (!key) return { ok: false, status: 400, error: "unknown agent" };
    if (!recipients.includes(key)) recipients.push(key);
  }
  if (recipients.length > DIALOG_LIMITS.recipients) {
    return { ok: false, status: 400, error: `too many recipients (max ${DIALOG_LIMITS.recipients})` };
  }
  // Sole-self stays a 400 here (worker records a ticket comment when a
  // ticket ref is present, PRJ-704); self among others is stripped.
  let suppressedSelf = false;
  if (recipients.includes(sender)) {
    if (recipients.length === 1) return { ok: false, status: 400, error: "cannot message yourself" };
    const others = recipients.filter((recipient) => recipient !== sender);
    recipients.length = 0;
    recipients.push(...others);
    suppressedSelf = true;
  }

  if (typeof record.message !== "string") return { ok: false, status: 400, error: "invalid message" };
  const message = record.message.replace(/\r\n/g, "\n");
  if (message.trim().length < 1 || message.length > DIALOG_LIMITS.message) {
    return { ok: false, status: 400, error: "invalid message" };
  }

  let channel: string = DIALOG_DEFAULT_CHANNEL;
  const channelRaw = record.channel;
  if (channelRaw != null && channelRaw !== "") {
    if (typeof channelRaw !== "string" || !CHANNEL.test(channelRaw)) return { ok: false, status: 400, error: "invalid channel" };
    channel = channelRaw;
  }

  const ticket = parseTicket(record.ticket ?? record.ticketRef);
  if (!ticket.ok) return ticket;

  const replyTo = parseOptionalId(record.replyTo ?? record.reply_to, "invalid replyTo");
  if (!replyTo.ok) return replyTo;
  const threadRef = parseOptionalId(record.threadRef ?? record.thread_ref, "invalid threadRef");
  if (!threadRef.ok) return threadRef;

  let externalRef: string | null = null;
  const externalRaw = record.externalRef ?? record.external_ref;
  if (externalRaw != null && externalRaw !== "") {
    if (typeof externalRaw !== "string" || !EXTERNAL_REF.test(externalRaw.trim())) {
      return { ok: false, status: 400, error: "invalid externalRef" };
    }
    externalRef = externalRaw.trim();
  }

  return {
    ok: true,
    value: {
      sender,
      recipients,
      message,
      channel,
      ticket: ticket.value,
      replyTo: replyTo.value,
      threadRef: threadRef.value,
      externalRef,
      suppressedSelf,
    },
  };
}

export function parseDialogListQuery(input: {
  agent?: string | null;
  between?: string | null;
  ticket?: string | null;
  channel?: string | null;
  since?: string | null;
  limit?: string | null;
  cursor?: string | null;
}): BoardResult<DialogListQuery> {
  const agentRaw = input.agent?.trim() ?? "";
  const agent = agentRaw ? boardAgentKey(agentRaw) : null;
  if (agentRaw && !agent) return { ok: false, status: 400, error: "unknown agent" };

  let between: [string, string] | null = null;
  const betweenRaw = input.between?.trim() ?? "";
  if (betweenRaw) {
    const parts = betweenRaw.split(",").map((part) => part.trim()).filter(Boolean);
    if (parts.length !== 2) return { ok: false, status: 400, error: "between must be two agents" };
    const left = boardAgentKey(parts[0] ?? "");
    const right = boardAgentKey(parts[1] ?? "");
    if (!left || !right) return { ok: false, status: 400, error: "unknown agent" };
    if (left === right) return { ok: false, status: 400, error: "between must be two agents" };
    between = [left, right];
  }

  const ticketRaw = input.ticket?.trim() ?? "";
  if (ticketRaw.length > DIALOG_LIMITS.ticketLength) return { ok: false, status: 400, error: "invalid ticket" };

  const channelRaw = input.channel?.trim() ?? "";
  if (channelRaw && !CHANNEL.test(channelRaw)) return { ok: false, status: 400, error: "invalid channel" };

  let since: string | null = null;
  const sinceRaw = input.since?.trim() ?? "";
  if (sinceRaw) {
    const time = Date.parse(sinceRaw);
    if (!Number.isFinite(time)) return { ok: false, status: 400, error: "invalid since" };
    since = new Date(time).toISOString();
  }

  const cursorRaw = input.cursor?.trim() ?? "";
  if (cursorRaw && !MESSAGE_ID.test(cursorRaw)) return { ok: false, status: 400, error: "invalid cursor" };

  let limit: number = DIALOG_LIMITS.listDefault;
  const limitRaw = input.limit?.trim() ?? "";
  if (limitRaw) {
    if (!/^[0-9]+$/.test(limitRaw)) return { ok: false, status: 400, error: "invalid limit" };
    limit = Math.min(DIALOG_LIMITS.listMax, Number(limitRaw));
    if (limit < 1) return { ok: false, status: 400, error: "invalid limit" };
  }

  return {
    ok: true,
    value: {
      agent,
      between,
      ticket: ticketRaw || null,
      channel: channelRaw || null,
      since,
      limit,
      cursor: cursorRaw || null,
    },
  };
}

function parseOptionalId(value: unknown, error: string): BoardResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !MESSAGE_ID.test(value)) return { ok: false, status: 400, error };
  return { ok: true, value };
}

function parseTicket(value: unknown): BoardResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid ticket" };
  const ticket = value.trim();
  if (ticket.length > DIALOG_LIMITS.ticketLength) return { ok: false, status: 400, error: "invalid ticket" };
  if (/^https?:\/\//i.test(ticket)) {
    try {
      new URL(ticket);
      if (/\s/.test(ticket)) return { ok: false, status: 400, error: "invalid ticket" };
    } catch {
      return { ok: false, status: 400, error: "invalid ticket" };
    }
    return { ok: true, value: ticket };
  }
  if (!TICKET_REF.test(ticket)) return { ok: false, status: 400, error: "invalid ticket" };
  return { ok: true, value: ticket };
}

import { KNOWN_AGENTS, canonicalAgentKey } from "./agents.ts";

export type BoardResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 401 | 403; error: string };

/** Same canonicalisation as boardAgentKey, without an import cycle. */
function inboxAgentKey(name: string | null | undefined): string | null {
  const key = canonicalAgentKey(name);
  if (!key || !/^[a-z0-9][a-z0-9_-]*$/.test(key)) return null;
  return (KNOWN_AGENTS as readonly string[]).includes(key) || key === "persona-bot" ? key : null;
}

/**
 * Inbox QoL shared by pings, the board and notifications (PRJ-699, PRJ-700):
 * per-recipient/agent snooze/archive/star/pin state, bulk state actions,
 * board reactions, ticket-ref normalisation for rich context, and per-agent
 * notification preferences (quiet hours, digest mode, kind/rule toggles).
 * Pure parsing/decisions live here; the worker owns SQL.
 */

export const INBOX_STATES = ["active", "unread", "read", "archived", "snoozed", "starred", "pinned", "all"] as const;
export type InboxState = (typeof INBOX_STATES)[number];

export const INBOX_SORTS = ["newest", "oldest", "priority", "unread_first", "pinned_first"] as const;
export type InboxSort = (typeof INBOX_SORTS)[number];

export function parseInboxState(raw: string | null | undefined): BoardResult<InboxState> {
  const value = raw?.trim() ?? "";
  if (!value) return { ok: true, value: "active" };
  if ((INBOX_STATES as readonly string[]).includes(value)) return { ok: true, value: value as InboxState };
  return { ok: false, status: 400, error: `invalid state (one of ${INBOX_STATES.join(", ")})` };
}

export function parseInboxSort(raw: string | null | undefined): BoardResult<InboxSort> {
  const value = raw?.trim() ?? "";
  if (!value) return { ok: true, value: "newest" };
  if ((INBOX_SORTS as readonly string[]).includes(value)) return { ok: true, value: value as InboxSort };
  return { ok: false, status: 400, error: `invalid sort (one of ${INBOX_SORTS.join(", ")})` };
}

export const INBOX_ACTIONS = [
  "read", "unread", "archive", "unarchive", "snooze", "unsnooze", "star", "unstar", "pin", "unpin",
] as const;
export type InboxAction = (typeof INBOX_ACTIONS)[number];

export interface InboxStateRequest {
  agent: string;
  action: InboxAction;
  all: boolean;
  ids: string[];
  /** ISO timestamp for snooze; null for other actions. */
  snoozedUntil: string | null;
}

const ITEM_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
export const INBOX_BULK_MAX = 100;

/**
 * Parse a bulk state action: `{action, ids}` or `{action, all: true}`.
 * Snooze takes `snoozeMinutes` (5..10080) or `snoozedUntil` (ISO, future,
 * at most 30 days out); the default snooze is 4 hours.
 */
export function parseInboxStateAction(input: unknown, tokenAgent: string, nowMs = Date.now()): BoardResult<InboxStateRequest> {
  const agent = inboxAgentKey(tokenAgent);
  if (!agent) return { ok: false, status: 401, error: "unauthorized" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;
  for (const field of ["agent", "for"] as const) {
    if (!(field in record) || record[field] == null) continue;
    const requested = inboxAgentKey(typeof record[field] === "string" ? record[field] : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== agent) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }
  const action = typeof record.action === "string" ? record.action.trim() : "";
  if (!(INBOX_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, status: 400, error: `invalid action (one of ${INBOX_ACTIONS.join(", ")})` };
  }
  const all = record.all === true;
  const rawIds = record.ids ?? record.ping_ids ?? record.pingIds ?? record.post_ids ?? record.postIds;
  const hasIds = Array.isArray(rawIds) && rawIds.length > 0;
  if (all && hasIds) return { ok: false, status: 400, error: "pass ids or all, not both" };
  if (!all && !hasIds) return { ok: false, status: 400, error: "ids or all is required" };
  const ids: string[] = [];
  if (!all) {
    if (!Array.isArray(rawIds) || rawIds.length > INBOX_BULK_MAX) {
      return { ok: false, status: 400, error: `too many ids (max ${INBOX_BULK_MAX})` };
    }
    for (const id of rawIds) {
      if (typeof id !== "string" || !ITEM_ID.test(id)) return { ok: false, status: 400, error: "invalid id" };
      if (!ids.includes(id)) ids.push(id);
    }
  }
  let snoozedUntil: string | null = null;
  if (action === "snooze") {
    const minutesRaw = record.snoozeMinutes ?? record.snooze_minutes;
    const untilRaw = record.snoozedUntil ?? record.snoozed_until;
    if (untilRaw != null && untilRaw !== "") {
      if (typeof untilRaw !== "string") return { ok: false, status: 400, error: "invalid snoozedUntil" };
      const time = Date.parse(untilRaw);
      if (!Number.isFinite(time) || time <= nowMs) return { ok: false, status: 400, error: "snoozedUntil must be in the future" };
      if (time - nowMs > 30 * 24 * 3_600_000) return { ok: false, status: 400, error: "snooze is at most 30 days" };
      snoozedUntil = new Date(time).toISOString();
    } else if (minutesRaw != null) {
      if (typeof minutesRaw !== "number" || !Number.isFinite(minutesRaw)) return { ok: false, status: 400, error: "invalid snoozeMinutes" };
      const minutes = Math.floor(minutesRaw);
      if (minutes < 5 || minutes > 7 * 24 * 60) return { ok: false, status: 400, error: "snoozeMinutes must be 5..10080" };
      snoozedUntil = new Date(nowMs + minutes * 60_000).toISOString();
    } else {
      snoozedUntil = new Date(nowMs + 4 * 3_600_000).toISOString();
    }
  }
  return { ok: true, value: { agent, action: action as InboxAction, all, ids, snoozedUntil } };
}

export const BOARD_REACTIONS = ["ack", "thanks", "eyes", "fire", "blocked", "done", "question"] as const;
export type BoardReaction = (typeof BOARD_REACTIONS)[number];

export function parseBoardReaction(input: unknown): BoardResult<{ reaction: BoardReaction; remove: boolean }> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;
  const reaction = typeof record.reaction === "string" ? record.reaction.trim() : "";
  if (!(BOARD_REACTIONS as readonly string[]).includes(reaction)) {
    return { ok: false, status: 400, error: `invalid reaction (one of ${BOARD_REACTIONS.join(", ")})` };
  }
  return { ok: true, value: { reaction: reaction as BoardReaction, remove: record.remove === true } };
}

/**
 * Normalise a stored ticket ref to the human key plus lookup variants.
 * Legacy blocker pings stored the raw display id (`linear:ADE-66`), which
 * read as machine noise; the key is `ADE-66`, the display id stays for
 * links/lookups. `github:owner/repo#12` -> `owner/repo#12`,
 * `projects:PRJ-1` -> `PRJ-1`.
 */
export interface TicketRefParts {
  /** Human key, e.g. ADE-66, PRJ-698, owner/repo#12. */
  key: string;
  /** Stored display id when the ref carried a source prefix. */
  displayId: string | null;
  source: string | null;
  /** Every variant worth matching against issues.id/display_id/identifier. */
  variants: string[];
}

export function ticketRefParts(ref: string | null | undefined): TicketRefParts | null {
  const raw = ref?.trim() ?? "";
  if (!raw) return null;
  const match = /^(linear|github|projects):(.+)$/.exec(raw);
  if (match) {
    const source = match[1] ?? null;
    const key = match[2] ?? raw;
    return { key, displayId: raw, source, variants: [...new Set([raw, key])] };
  }
  return { key: raw, displayId: null, source: null, variants: [raw] };
}

/** Projects-site href for a ticket ref/display id. */
export function ticketHref(ref: string | null | undefined): string | null {
  const raw = ref?.trim() ?? "";
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  return `/issues/${encodeURIComponent(raw)}`;
}

// ---- notification preferences ---------------------------------------------

export const DIGEST_MODES = ["instant", "daily", "weekly", "off"] as const;
export type DigestMode = (typeof DIGEST_MODES)[number];

export const PREFERENCE_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type PreferencePriority = (typeof PREFERENCE_PRIORITIES)[number];

export interface NotificationPreferences {
  agent: string;
  /** "HH:MM" local wall-clock, or null when quiet hours are off. */
  quietStart: string | null;
  quietEnd: string | null;
  timezone: string;
  digestMode: DigestMode;
  minPriority: PreferencePriority;
  /** Per ping-kind toggles; absent = on. */
  kinds: Record<string, boolean>;
  /** Per notification-rule / auto-source toggles; absent = on. */
  rules: Record<string, boolean>;
  updatedAt: string | null;
}

export function defaultNotificationPreferences(agent: string): NotificationPreferences {
  return {
    agent,
    quietStart: null,
    quietEnd: null,
    timezone: "Europe/London",
    digestMode: "instant",
    minPriority: "low",
    kinds: {},
    rules: {},
    updatedAt: null,
  };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

function boolRecord(value: unknown): Record<string, boolean> | null {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(key) || typeof entry !== "boolean") return null;
    out[key] = entry;
  }
  return out;
}

/** Parse a preferences update; omitted fields keep the current values. */
export function parseNotificationPreferences(
  input: unknown,
  agent: string,
  current: NotificationPreferences,
): BoardResult<NotificationPreferences> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, status: 400, error: "invalid json" };
  const record = input as Record<string, unknown>;
  const next: NotificationPreferences = { ...current, agent, kinds: { ...current.kinds }, rules: { ...current.rules } };

  const quiet = record.quietHours ?? record.quiet_hours;
  if (quiet !== undefined) {
    if (quiet === null) {
      next.quietStart = null;
      next.quietEnd = null;
    } else if (typeof quiet === "object" && !Array.isArray(quiet)) {
      const q = quiet as Record<string, unknown>;
      const start = q.start ?? null;
      const end = q.end ?? null;
      if (start === null && end === null) {
        next.quietStart = null;
        next.quietEnd = null;
      } else if (typeof start === "string" && typeof end === "string" && CLOCK.test(start) && CLOCK.test(end) && start !== end) {
        next.quietStart = start;
        next.quietEnd = end;
      } else {
        return { ok: false, status: 400, error: "quietHours needs start and end as HH:MM (different), or null" };
      }
      if (q.timezone !== undefined) {
        if (typeof q.timezone !== "string" || !isTimeZone(q.timezone)) return { ok: false, status: 400, error: "invalid timezone" };
        next.timezone = q.timezone;
      }
    } else {
      return { ok: false, status: 400, error: "invalid quietHours" };
    }
  }
  if (record.timezone !== undefined) {
    if (typeof record.timezone !== "string" || !isTimeZone(record.timezone)) return { ok: false, status: 400, error: "invalid timezone" };
    next.timezone = record.timezone;
  }
  const digest = record.digestMode ?? record.digest_mode;
  if (digest !== undefined) {
    if (typeof digest !== "string" || !(DIGEST_MODES as readonly string[]).includes(digest)) {
      return { ok: false, status: 400, error: `invalid digestMode (one of ${DIGEST_MODES.join(", ")})` };
    }
    next.digestMode = digest as DigestMode;
  }
  const minPriority = record.minPriority ?? record.min_priority;
  if (minPriority !== undefined) {
    if (typeof minPriority !== "string" || !(PREFERENCE_PRIORITIES as readonly string[]).includes(minPriority)) {
      return { ok: false, status: 400, error: `invalid minPriority (one of ${PREFERENCE_PRIORITIES.join(", ")})` };
    }
    next.minPriority = minPriority as PreferencePriority;
  }
  if (record.kinds !== undefined) {
    const kinds = boolRecord(record.kinds);
    if (!kinds) return { ok: false, status: 400, error: "invalid kinds (object of booleans)" };
    next.kinds = { ...next.kinds, ...kinds };
  }
  if (record.rules !== undefined) {
    const rules = boolRecord(record.rules);
    if (!rules) return { ok: false, status: 400, error: "invalid rules (object of booleans)" };
    next.rules = { ...next.rules, ...rules };
  }
  return { ok: true, value: next };
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function minutesOf(clock: string): number {
  const [hours = 0, minutes = 0] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Local wall-clock minutes for `nowMs` in the preference timezone. */
export function localMinutes(timezone: string, nowMs: number): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date(nowMs));
    const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
    return hour * 60 + minute;
  } catch {
    const date = new Date(nowMs);
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

export function inQuietHours(prefs: Pick<NotificationPreferences, "quietStart" | "quietEnd" | "timezone">, nowMs = Date.now()): boolean {
  if (!prefs.quietStart || !prefs.quietEnd) return false;
  const start = minutesOf(prefs.quietStart);
  const end = minutesOf(prefs.quietEnd);
  const now = localMinutes(prefs.timezone, nowMs);
  // Overnight windows (22:00-07:00) wrap past midnight.
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export type DeliveryDecision = "deliver" | "digest" | "suppress";

const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

/**
 * Should an automatic notification reach the inbox now, wait for a digest,
 * or not be sent at all? Urgent always breaks through quiet hours and
 * digest mode (but not an explicit kind/rule off or digestMode "off" with
 * a non-urgent priority). Manual pings never consult this.
 */
export function deliveryDecision(
  prefs: NotificationPreferences,
  input: { kind: string; priority: string; rule?: string | null },
  nowMs = Date.now(),
): DeliveryDecision {
  if (prefs.kinds[input.kind] === false) return "suppress";
  if (input.rule && prefs.rules[input.rule] === false) return "suppress";
  const rank = PRIORITY_RANK[input.priority] ?? 1;
  if (rank < (PRIORITY_RANK[prefs.minPriority] ?? 0)) return "suppress";
  if (input.priority === "urgent") return "deliver";
  if (prefs.digestMode === "off") return "suppress";
  if (prefs.digestMode === "daily" || prefs.digestMode === "weekly") return "digest";
  if (inQuietHours(prefs, nowMs)) return "digest";
  return "deliver";
}

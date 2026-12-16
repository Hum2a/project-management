/**
 * QoL helpers for pings / inbox / board (PRJ-701/702/703).
 *
 * Pure functions, unit-tested without a DOM. Everything here is tolerant
 * of optional fields the backend may add later (kind/priority/project on
 * inbox items, state/snoozedUntil/archivedAt on pings, richer ticket
 * context payloads): unknown shapes degrade to today's behaviour instead
 * of breaking.
 *
 * Root cause this fixes: auto blocker pings carry ticket="linear:ADE-66"
 * and the UI rendered /issues/linear:ADE-66 (broken) with a message of
 * bare keys. Refs are normalised here once and reused everywhere.
 */
import type { InboxItem } from "@/lib/desk";

// ---- Ticket refs ------------------------------------------------------------

export type TicketSource = "linear" | "github" | "projects" | "url" | "unknown";

export interface TicketRef {
  /** As received, e.g. "linear:ADE-66". */
  raw: string;
  /** Clean display key, e.g. "ADE-66", "PRJ-471", "Hum2a/repo#12". */
  key: string;
  source: TicketSource;
  /** In-app Projects route that actually resolves. */
  projectsHref: string;
  /** Linear/GitHub URL when it can be derived without guessing. */
  externalHref: string | null;
  externalLabel: string | null;
  /** Key for GET /api/tickets/:key/context (backend may widen this). */
  contextKey: string;
  /** Key for GET /api/issues/:id (unified detail, works today). */
  issueKey: string;
  isNative: boolean;
}

const LINEAR_WS = /^linear:([a-z0-9][a-z0-9-]*):([A-Za-z][A-Za-z0-9]*-\d+)$/i;
const LINEAR = /^linear:([A-Za-z][A-Za-z0-9]*-\d+)$/i;
const GITHUB = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/i;
const NATIVE = /^PRJ-(\d+)$/i;
const BARE_LINEAR = /^([A-Z][A-Z0-9]{1,9}-\d+)$/;

export function normalizeTicketRef(value: string | null | undefined): TicketRef | null {
  const raw = value?.trim();
  if (!raw) return null;

  if (/^https?:\/\//i.test(raw)) {
    // A Projects issue URL or a GitHub/Linear URL pasted as the ref.
    const projects = raw.match(/\/issues\/([^/?#]+)/);
    if (projects?.[1] && /projects\.humza\.website/i.test(raw)) {
      const inner = normalizeTicketRef(safeDecode(projects[1]));
      if (inner) return { ...inner, raw };
    }
    const gh = raw.match(/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)/i);
    if (gh?.[1] && gh[2]) {
      const inner = normalizeTicketRef(`github:${gh[1]}#${gh[2]}`);
      if (inner) return { ...inner, raw, externalHref: raw };
    }
    const lin = raw.match(/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)/i);
    if (lin?.[1]) {
      const inner = normalizeTicketRef(`linear:${lin[1]}`);
      if (inner) return { ...inner, raw, externalHref: raw, externalLabel: "Linear" };
    }
    return {
      raw,
      key: raw.replace(/^https?:\/\//i, "").slice(0, 60),
      source: "url",
      projectsHref: raw,
      externalHref: raw,
      externalLabel: "Open link",
      contextKey: raw,
      issueKey: raw,
      isNative: false,
    };
  }

  const native = raw.match(NATIVE);
  if (native?.[1]) {
    const key = `PRJ-${native[1]}`;
    return {
      raw, key, source: "projects",
      projectsHref: `/issues/${key}`,
      externalHref: null, externalLabel: null,
      contextKey: key, issueKey: key, isNative: true,
    };
  }

  const gh = raw.match(GITHUB);
  if (gh?.[1] && gh[2]) {
    const repo = gh[1];
    const number = gh[2];
    return {
      raw, key: `${repo}#${number}`, source: "github",
      // Unified issue detail accepts github:owner/repo#n (see ticket-route tests).
      projectsHref: `/issues/${encodeURIComponent(`github:${repo}#${number}`)}`,
      externalHref: `https://github.com/${repo}/issues/${number}`,
      externalLabel: "GitHub",
      contextKey: `github:${repo}#${number}`,
      issueKey: `github:${repo}#${number}`,
      isNative: false,
    };
  }

  const linearKey = raw.match(LINEAR_WS)?.[2] ?? raw.match(LINEAR)?.[1] ?? raw.match(BARE_LINEAR)?.[1];
  if (linearKey) {
    const key = linearKey.toUpperCase();
    return {
      raw, key, source: "linear",
      // /issues/ADE-66 resolves; /issues/linear:ADE-66 does not.
      projectsHref: `/issues/${key}`,
      // Workspace slug is not in the ref; the context fetch supplies the
      // real Linear URL. Never guess a workspace.
      externalHref: null, externalLabel: "Linear",
      contextKey: key, issueKey: key, isNative: false,
    };
  }

  return {
    raw, key: raw, source: "unknown",
    projectsHref: `/issues/${encodeURIComponent(raw)}`,
    externalHref: null, externalLabel: null,
    contextKey: raw, issueKey: raw, isNative: false,
  };
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Rewrite a server-supplied href that points at a prefixed ref
 * (/issues/linear%3AADE-66, /issues/linear:ADE-66) to the route that
 * resolves. Non-issue hrefs pass through untouched.
 */
export function fixIssueHref(href: string | null | undefined, ticketRef?: string | null): string {
  if (!href) return normalizeTicketRef(ticketRef)?.projectsHref ?? "/inbox";
  const match = href.match(/^\/issues\/([^/?#]+)(.*)$/);
  if (match?.[1]) {
    const ref = normalizeTicketRef(safeDecode(match[1]));
    if (ref && ref.source !== "unknown") return ref.projectsHref + (match[2] ?? "");
  }
  return href;
}

/** Every ticket ref mentioned in free text, deduped by clean key. */
export function extractTicketRefs(text: string | null | undefined): TicketRef[] {
  if (!text) return [];
  const found = new Map<string, TicketRef>();
  const patterns = [
    /linear:(?:[a-z0-9][a-z0-9-]*:)?[A-Za-z][A-Za-z0-9]*-\d+/gi,
    /github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+/gi,
    /\bPRJ-\d+\b/gi,
    /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const ref = normalizeTicketRef(match[0]);
      if (ref && !found.has(ref.key)) found.set(ref.key, ref);
    }
  }
  return [...found.values()];
}

// ---- Auto blocker pings -----------------------------------------------------

export interface PingLike {
  id: string;
  from?: string | null;
  to?: string | null;
  kind?: string;
  priority?: string | number;
  message?: string;
  body?: string | null;
  title?: string;
  ticket?: string | null;
  ticketRef?: string | null;
  autoSource?: string | null;
  read?: boolean;
  unread?: boolean;
  createdAt?: string | null;
  projectName?: string | null;
  project?: { name?: string | null } | string | null;
  state?: string | null;
  snoozedUntil?: string | null;
  archivedAt?: string | null;
  ticketTitle?: string | null;
}

export function pingTicket(ping: PingLike): string | null {
  return ping.ticket ?? ping.ticketRef ?? null;
}

export function isAutoBlockerPing(ping: PingLike): boolean {
  if (ping.autoSource === "blocker") return true;
  const text = ping.message ?? ping.body ?? "";
  return /^Your ticket \S+ is blocking \d+ open tickets?:/.test(text);
}

export interface BlockerParse {
  blocker: TicketRef;
  downstream: TicketRef[];
}

/** "Your ticket linear:ADE-66 is blocking 1 open ticket: linear:ADE-70. …" */
export function parseBlockerMessage(message: string | null | undefined, ticket?: string | null): BlockerParse | null {
  const text = message ?? "";
  const head = text.match(/Your ticket (\S+) is blocking \d+ open tickets?:\s*([^.]*)\./);
  const blocker = normalizeTicketRef(head?.[1] ?? ticket);
  if (!blocker) return null;
  const downstream = extractTicketRefs(head?.[2] ?? "").filter((ref) => ref.key !== blocker.key);
  if (!head && downstream.length === 0) return null;
  return { blocker, downstream };
}

export interface PingGroup<T extends PingLike> {
  autoBlocker: T[];
  rest: T[];
  /** Distinct downstream tickets held up across the grouped pings. */
  downstreamCount: number;
  unreadAuto: number;
}

export function groupAutoBlockerPings<T extends PingLike>(pings: readonly T[]): PingGroup<T> {
  const autoBlocker: T[] = [];
  const rest: T[] = [];
  const downstream = new Set<string>();
  for (const ping of pings) {
    if (isAutoBlockerPing(ping)) {
      autoBlocker.push(ping);
      for (const ref of parseBlockerMessage(ping.message ?? ping.body, pingTicket(ping))?.downstream ?? []) {
        downstream.add(ref.key);
      }
    } else {
      rest.push(ping);
    }
  }
  return {
    autoBlocker,
    rest,
    downstreamCount: downstream.size,
    unreadAuto: autoBlocker.filter((ping) => ping.unread ?? ping.read === false).length,
  };
}

// ---- Filtering / grouping (pings + inbox) -----------------------------------

export interface QolFilters {
  query: string;
  kind: string; // all | ping kind | inbox channel
  agent: string; // all | agent key (sender)
  project: string; // all | project name
  read: string; // all | unread | read
  priority: string; // all | urgent | high | normal | low
}

export const EMPTY_FILTERS: QolFilters = {
  query: "", kind: "all", agent: "all", project: "all", read: "all", priority: "all",
};

export function priorityLabel(priority: string | number | null | undefined): string | null {
  if (priority == null || priority === "") return null;
  if (typeof priority === "number") {
    return { 1: "urgent", 2: "high", 3: "normal", 4: "low" }[priority] ?? null;
  }
  const value = priority.toLowerCase();
  if (value === "medium") return "normal";
  return ["urgent", "high", "normal", "low"].includes(value) ? value : value;
}

function projectOf(item: PingLike): string | null {
  if (item.projectName) return item.projectName;
  if (typeof item.project === "string") return item.project;
  return item.project?.name ?? null;
}

function matchesQuery(haystacks: (string | null | undefined)[], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return haystacks.some((value) => value?.toLowerCase().includes(needle));
}

export function filterPings<T extends PingLike>(pings: readonly T[], filters: QolFilters): T[] {
  return pings.filter((ping) => {
    if (filters.kind !== "all" && ping.kind !== filters.kind) return false;
    if (filters.agent !== "all" && ping.from !== filters.agent) return false;
    if (filters.project !== "all" && projectOf(ping) !== filters.project) return false;
    const unread = ping.unread ?? ping.read === false;
    if (filters.read === "unread" && !unread) return false;
    if (filters.read === "read" && unread) return false;
    if (filters.priority !== "all" && priorityLabel(ping.priority) !== filters.priority) return false;
    return matchesQuery(
      [ping.message, ping.body, ping.title, ping.from, ping.to, pingTicket(ping), ping.ticketTitle, projectOf(ping)],
      filters.query,
    );
  });
}

export type QolInboxItem = InboxItem & PingLike & { channel: InboxItem["channel"] };

export function filterInboxQol(items: readonly QolInboxItem[], filters: QolFilters): QolInboxItem[] {
  return items.filter((item) => {
    // kind filter matches either the channel or an optional ping kind.
    if (filters.kind !== "all" && item.channel !== filters.kind && item.kind !== filters.kind) return false;
    if (filters.agent !== "all" && item.from !== filters.agent) return false;
    if (filters.project !== "all" && projectOf(item) !== filters.project) return false;
    if (filters.read === "unread" && !item.unread) return false;
    if (filters.read === "read" && item.unread) return false;
    if (filters.priority !== "all" && priorityLabel(item.priority) !== filters.priority) return false;
    return matchesQuery(
      [item.title, item.body, item.from, item.ticketRef, item.ticketTitle, projectOf(item)],
      filters.query,
    );
  });
}

export type GroupBy = "none" | "channel" | "agent" | "project" | "kind" | "day";

export interface ItemGroup<T> {
  label: string;
  items: T[];
  unread: number;
}

export function groupInbox(items: readonly QolInboxItem[], by: GroupBy): ItemGroup<QolInboxItem>[] {
  if (by === "none") {
    return [{ label: "", items: [...items], unread: items.filter((item) => item.unread).length }];
  }
  const groups = new Map<string, QolInboxItem[]>();
  for (const item of items) {
    let label: string;
    switch (by) {
      case "channel":
        label = item.channel;
        break;
      case "agent":
        label = item.from ?? "No sender";
        break;
      case "project":
        label = projectOf(item) ?? "No project";
        break;
      case "kind":
        label = item.kind ?? item.channel;
        break;
      case "day":
        label = item.createdAt ? item.createdAt.slice(0, 10) : "Undated";
        break;
    }
    const bucket = groups.get(label) ?? [];
    bucket.push(item);
    groups.set(label, bucket);
  }
  return [...groups.entries()].map(([label, bucket]) => ({
    label,
    items: bucket,
    unread: bucket.filter((item) => item.unread).length,
  }));
}

// ---- Needs-decision templates ------------------------------------------------

export interface ReplyTemplate {
  id: string;
  label: string;
  body: string;
}

export const DECISION_TEMPLATES: ReplyTemplate[] = [
  { id: "approve", label: "Approve", body: "Approved — go ahead." },
  { id: "reject", label: "Reject", body: "Not approved — please don't do that; park it and tell me the alternatives." },
  { id: "default", label: "Use your default", body: "Use your recommended default and keep moving — no need to wait on me." },
  { id: "defer", label: "Defer", body: "Deferring this for now — leave it parked and I'll come back to it." },
];

export function needsDecision(item: PingLike & { channel?: string }): boolean {
  if (item.kind === "question" || item.kind === "review-request") return true;
  if (item.channel === "ticket") return true;
  const text = `${item.title ?? ""} ${item.message ?? item.body ?? ""}`.toLowerCase();
  return /\b(decision|decide|approve|approval|your call|needs you|sign[- ]off|go ahead\?|which .*\?)/.test(text);
}

// ---- Local snooze / archive state -------------------------------------------
// Used when no server state endpoint answers; labelled "on this device".

export interface LocalEntry {
  snoozedUntil?: string;
  archived?: boolean;
  at: string;
}

export type LocalState = Record<string, LocalEntry>;

export const LOCAL_STATE_KEY = "pm-qol-item-state";

export function readLocalState(storage: Pick<Storage, "getItem"> | null): LocalState {
  try {
    const parsed = JSON.parse(storage?.getItem(LOCAL_STATE_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const state: LocalState = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (entry && typeof entry === "object") state[id] = entry as LocalEntry;
    }
    return state;
  } catch {
    return {};
  }
}

export function writeLocalState(storage: Pick<Storage, "setItem"> | null, state: LocalState): void {
  try {
    storage?.setItem(LOCAL_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage full/blocked: state just won't persist.
  }
}

/** Hidden by local snooze/archive or by server-reported state fields. */
export function isHidden(item: PingLike, local: LocalState, now = Date.now()): boolean {
  if (item.archivedAt || item.state === "archived") return true;
  if (item.snoozedUntil && Date.parse(item.snoozedUntil) > now) return true;
  if (item.state === "snoozed" && !item.snoozedUntil) return true;
  const entry = local[item.id];
  if (!entry) return false;
  if (entry.archived) return true;
  return Boolean(entry.snoozedUntil && Date.parse(entry.snoozedUntil) > now);
}

export function snoozeOptions(now = new Date()): { label: string; until: string }[] {
  const hour = new Date(now.getTime() + 3_600_000);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const nextWeek = new Date(now);
  nextWeek.setDate(nextWeek.getDate() + 7);
  nextWeek.setHours(9, 0, 0, 0);
  return [
    { label: "Snooze 1h", until: hour.toISOString() },
    { label: "Snooze till tomorrow 9am", until: tomorrow.toISOString() },
    { label: "Snooze 1 week", until: nextWeek.toISOString() },
  ];
}

// ---- Keyboard ----------------------------------------------------------------

export function moveIndex(current: number, delta: number, length: number): number {
  if (length === 0) return -1;
  if (current < 0) return delta > 0 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, current + delta));
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
}

// ---- Ticket context (tolerant parse) -----------------------------------------

export interface ContextRelation {
  ref: TicketRef;
  title: string | null;
  state: string | null;
}

export interface TicketContext {
  key: string;
  title: string | null;
  state: string | null;
  agent: string | null;
  project: string | null;
  priority: string | null;
  blocked: boolean;
  url: string | null;
  sourceKind: string | null;
  description: string | null;
  blockedBy: ContextRelation[];
  blocks: ContextRelation[];
  suggestedNextAction: string | null;
  blockedReason: string | null;
}

type AnyRecord = Record<string, unknown>;

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function relationOf(entry: unknown): ContextRelation | null {
  if (typeof entry === "string") {
    const ref = normalizeTicketRef(entry);
    return ref ? { ref, title: null, state: null } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const record = entry as AnyRecord;
  const ref = normalizeTicketRef(
    str(record.otherIdentifier) ?? str(record.key) ?? str(record.ref) ?? str(record.identifier) ?? str(record.displayId) ?? str(record.id),
  );
  if (!ref) return null;
  return {
    ref,
    title: str(record.otherTitle) ?? str(record.title),
    state: str(record.stateName) ?? str(record.state) ?? str(record.status),
  };
}

function dedupeRelations(entries: (ContextRelation | null)[], selfKey: string): ContextRelation[] {
  const seen = new Map<string, ContextRelation>();
  for (const entry of entries) {
    if (!entry || entry.ref.key === selfKey) continue;
    const existing = seen.get(entry.ref.key);
    if (!existing || (!existing.title && entry.title)) seen.set(entry.ref.key, entry);
  }
  return [...seen.values()];
}

/**
 * Parse either GET /api/tickets/:key/context ({ticket, relations:{…},
 * suggestedNextAction}) or GET /api/issues/:id ({identifier, stateName,
 * relations:[{role, otherIdentifier, otherTitle}]}) — and tolerate the
 * backend widening context to Linear/GitHub keys with either shape.
 */
export function parseTicketContext(payload: unknown, fallbackRef: TicketRef): TicketContext | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as AnyRecord;
  if (str(root.error) && !root.ticket && !root.identifier && !root.key) return null;
  const ticket = (root.ticket && typeof root.ticket === "object" ? root.ticket : root) as AnyRecord;
  const key = normalizeTicketRef(str(ticket.key) ?? str(root.key) ?? str(ticket.identifier) ?? fallbackRef.raw)?.key ?? fallbackRef.key;

  let blockedBy: ContextRelation[] = [];
  let blocks: ContextRelation[] = [];
  const relations = root.relations ?? ticket.relations;
  if (Array.isArray(relations)) {
    for (const entry of relations) {
      const role = entry && typeof entry === "object" ? str((entry as AnyRecord).role) ?? str((entry as AnyRecord).type) : null;
      const parsed = relationOf(entry);
      if (!parsed) continue;
      if (role === "blocked-by" || role === "blockedBy") blockedBy.push(parsed);
      else if (role === "blocks") blocks.push(parsed);
    }
  } else if (relations && typeof relations === "object") {
    const record = relations as AnyRecord;
    const list = (value: unknown) => (Array.isArray(value) ? value.map(relationOf) : []);
    blockedBy = list(record.blockedBy).filter((entry): entry is ContextRelation => entry != null);
    blocks = list(record.blocks).filter((entry): entry is ContextRelation => entry != null);
  }
  // Some shapes put flat key lists on the ticket itself.
  const flat = (value: unknown) => (Array.isArray(value) ? value.map(relationOf) : []);
  if (blockedBy.length === 0) blockedBy = flat(ticket.blockedBy).filter((e): e is ContextRelation => e != null);
  if (blocks.length === 0) blocks = flat(ticket.blocks).filter((e): e is ContextRelation => e != null);

  const project =
    str(ticket.projectName) ??
    (ticket.project && typeof ticket.project === "object" ? str((ticket.project as AnyRecord).name) : str(ticket.project)) ??
    (root.project && typeof root.project === "object" ? str((root.project as AnyRecord).name) : null);

  return {
    key,
    title: str(ticket.title),
    state: str(ticket.stateName) ?? str(ticket.status) ?? str(ticket.state),
    agent: str(ticket.agentKey) ?? str(ticket.agent),
    project,
    priority: priorityLabel(typeof ticket.priority === "number" || typeof ticket.priority === "string" ? ticket.priority : null),
    blocked: ticket.blocked === true || blockedBy.length > 0,
    url: str(ticket.url) ?? str(root.url),
    sourceKind: str(ticket.sourceKind) ?? str(root.sourceKind),
    description: str(ticket.description) ?? str(ticket.body),
    blockedBy: dedupeRelations(blockedBy, key),
    blocks: dedupeRelations(blocks, key),
    suggestedNextAction: str(root.suggestedNextAction) ?? str(ticket.suggestedNextAction),
    blockedReason: str(root.blockedReason) ?? str(ticket.blockedReason),
  };
}

/** One-line "what to do" for a context card when the API gives no action. */
export function contextAction(context: TicketContext): string {
  if (context.suggestedNextAction) return context.suggestedNextAction;
  if (context.blocks.length > 0) {
    const names = context.blocks.map((entry) => entry.ref.key).join(", ");
    return `Unblocking ${context.key} clears ${context.blocks.length} downstream ticket${context.blocks.length === 1 ? "" : "s"}: ${names}.`;
  }
  if (context.blockedBy.length > 0) {
    return `Waiting on ${context.blockedBy.map((entry) => entry.ref.key).join(", ")} — chase or reassign those first.`;
  }
  return "Open the ticket to act on it.";
}

/**
 * Pure helpers for the Dialog log page: URL filters, search, thread/timeline
 * grouping, compact summary counts and plain-text export. Kept out of the
 * view so the behaviour is unit-tested without a DOM (docs/testing.md).
 */

export interface DialogMessage {
  id: string;
  type: "ping" | "log";
  from: string;
  to: string;
  channel: string | null;
  kind: string;
  message: string;
  ticket: string | null;
  chainId: string;
  parentId: string | null;
  depth: number;
  createdAt: string;
  read: boolean;
  readAt?: string | null;
}

export interface DialogResponse {
  messages: DialogMessage[];
  next: string | null;
}

export type DialogView = "threads" | "timeline";
export type DialogOrder = "newest" | "oldest";

export interface DialogFilters {
  query: string;
  agent: string;
  withAgent: string;
  channel: string;
  ticket: string;
  kind: string;
  read: string;
  since: string;
  view: DialogView;
  order: DialogOrder;
}

export const EMPTY_DIALOG_FILTERS: DialogFilters = {
  query: "",
  agent: "",
  withAgent: "",
  channel: "",
  ticket: "",
  kind: "all",
  read: "all",
  since: "all",
  view: "threads",
  order: "newest",
};

export const DIALOG_KIND_OPTIONS: readonly (readonly [string, string])[] = [
  ["all", "All kinds"],
  ["ping", "Pings only"],
  ["log", "Logs only"],
  ["blocked", "Blocked"],
  ["question", "Questions"],
  ["review-request", "Review requests"],
  ["heads-up", "Heads-ups"],
  ["done", "Done"],
];

export const DIALOG_SINCE_OPTIONS: readonly (readonly [string, string])[] = [
  ["all", "Any time"],
  ["24h", "Last 24 hours"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
];

export const KIND_LABELS: Record<string, string> = {
  "heads-up": "Heads-up",
  question: "Question",
  "review-request": "Review request",
  blocked: "Blocked",
  done: "Done",
  log: "Log",
};

/** ISO lower bound for a "since" preset, or null for any time. */
export function dialogSinceIso(preset: string, now: Date | number = new Date()): string | null {
  const days = preset === "24h" ? 1 : preset === "7d" ? 7 : preset === "30d" ? 30 : 0;
  if (!days) return null;
  const time = now instanceof Date ? now.getTime() : now;
  return new Date(time - days * 86_400_000).toISOString();
}

export function dialogChannelOf(message: Pick<DialogMessage, "type" | "channel">): string {
  return message.channel ?? message.type;
}

/** Read URL params into the validated Dialog filters, keeping unknown values harmless. */
export function dialogFiltersFromParams(params: URLSearchParams): DialogFilters {
  const view = params.get("view") === "timeline" ? "timeline" : "threads";
  const order = params.get("order") === "oldest" ? "oldest" : "newest";
  const since = DIALOG_SINCE_OPTIONS.some(([value]) => value === params.get("since")) ? (params.get("since") ?? "all") : "all";
  const kind = DIALOG_KIND_OPTIONS.some(([value]) => value === params.get("kind")) ? (params.get("kind") ?? "all") : "all";
  const read = ["unread", "read"].includes(params.get("read") ?? "") ? (params.get("read") ?? "all") : "all";
  return {
    query: params.get("q") ?? "",
    agent: params.get("agent") ?? "",
    withAgent: params.get("with") ?? "",
    channel: params.get("channel") ?? "",
    ticket: params.get("ticket") ?? "",
    kind,
    read,
    since,
    view,
    order,
  };
}

const compareMessages = (left: DialogMessage, right: DialogMessage) =>
  (Date.parse(left.createdAt) || 0) - (Date.parse(right.createdAt) || 0) || left.id.localeCompare(right.id);

function queryTerms(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchesTeam(message: DialogMessage, filters: Pick<DialogFilters, "agent" | "withAgent">): boolean {
  const { agent, withAgent } = filters;
  if (agent && withAgent && agent !== withAgent) {
    return (
      (message.from === agent && message.to === withAgent) ||
      (message.from === withAgent && message.to === agent)
    );
  }
  const single = agent && withAgent && agent === withAgent ? agent : agent || withAgent;
  if (!single) return true;
  return message.from === single || message.to === single;
}

/** Client-side search and filters over the loaded log page. */
export function filterDialogMessages(messages: readonly DialogMessage[], filters: DialogFilters): DialogMessage[] {
  const terms = queryTerms(filters.query);
  const ticket = filters.ticket.trim().toLowerCase();
  return messages.filter((message) => {
    if (!matchesTeam(message, filters)) return false;
    if (filters.channel && dialogChannelOf(message) !== filters.channel) return false;
    if (ticket && !(message.ticket ?? "").toLowerCase().includes(ticket)) return false;
    if (filters.kind === "ping" && message.type !== "ping") return false;
    if (filters.kind === "log" && message.type !== "log") return false;
    if (filters.kind !== "all" && filters.kind !== "ping" && filters.kind !== "log") {
      if (message.type !== "ping" || message.kind !== filters.kind) return false;
    }
    if (filters.read === "unread" && !(message.type === "ping" && !message.read)) return false;
    if (filters.read === "read" && !(message.type === "ping" && message.read)) return false;
    if (!terms.length) return true;
    const haystack = [
      message.message,
      message.from,
      message.to,
      message.ticket ?? "",
      message.channel ?? "",
      message.kind,
      message.type,
      message.id,
    ]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export interface DialogThread {
  key: string;
  messages: DialogMessage[];
  agents: string[];
  channels: string[];
  pings: number;
  logs: number;
  unread: number;
  firstAt: string;
  lastAt: string;
}

/** Group messages into chains. Messages inside a thread stay chronological; threads sort by newest or oldest activity. */
export function groupDialogThreads(messages: readonly DialogMessage[], order: DialogOrder = "newest"): DialogThread[] {
  const byChain = new Map<string, DialogMessage[]>();
  for (const message of messages) {
    const key = message.chainId || message.id;
    const bucket = byChain.get(key) ?? [];
    bucket.push(message);
    byChain.set(key, bucket);
  }
  const threads = [...byChain.entries()].map(([key, bucket]): DialogThread => {
    const sorted = [...bucket].sort(compareMessages);
    const agents = [...new Set(sorted.flatMap((message) => [message.from, message.to]))].sort();
    const channels = [...new Set(sorted.map(dialogChannelOf))].sort();
    const firstAt = sorted[0]?.createdAt ?? "";
    const lastAt = sorted[sorted.length - 1]?.createdAt ?? "";
    return {
      key,
      messages: sorted,
      agents,
      channels,
      pings: sorted.filter((message) => message.type === "ping").length,
      logs: sorted.filter((message) => message.type === "log").length,
      unread: sorted.filter((message) => message.type === "ping" && !message.read).length,
      firstAt,
      lastAt,
    };
  });
  return threads.sort((left, right) => {
    const a = Date.parse(order === "oldest" ? left.firstAt : left.lastAt) || 0;
    const b = Date.parse(order === "oldest" ? right.firstAt : right.lastAt) || 0;
    return order === "oldest" ? a - b || left.key.localeCompare(right.key) : b - a || left.key.localeCompare(right.key);
  });
}

export function timelineDialog(messages: readonly DialogMessage[], order: DialogOrder = "newest"): DialogMessage[] {
  return [...messages].sort((left, right) => (order === "oldest" ? compareMessages(left, right) : compareMessages(right, left)));
}

export interface DialogDayGroup {
  key: string;
  label: string;
  messages: DialogMessage[];
}

const DAY_KEY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Group an ordered timeline into UK calendar days for readable date headings. */
export function groupDialogDays(messages: readonly DialogMessage[]): DialogDayGroup[] {
  const groups: DialogDayGroup[] = [];
  for (const message of messages) {
    const date = new Date(message.createdAt);
    const key = Number.isNaN(date.getTime()) ? "unknown" : DAY_KEY.format(date);
    const label = Number.isNaN(date.getTime()) ? "Unknown date" : DAY_LABEL.format(date);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.messages.push(message);
    else groups.push({ key, label, messages: [message] });
  }
  return groups;
}

export interface DialogSummary {
  total: number;
  threads: number;
  pings: number;
  logs: number;
  unread: number;
  agents: string[];
  channels: string[];
}

export function dialogSummary(messages: readonly DialogMessage[]): DialogSummary {
  const chains = new Set(messages.map((message) => message.chainId || message.id));
  const agents = new Set<string>();
  const channels = new Set<string>();
  for (const message of messages) {
    agents.add(message.from);
    agents.add(message.to);
    channels.add(dialogChannelOf(message));
  }
  return {
    total: messages.length,
    threads: chains.size,
    pings: messages.filter((message) => message.type === "ping").length,
    logs: messages.filter((message) => message.type === "log").length,
    unread: messages.filter((message) => message.type === "ping" && !message.read).length,
    agents: [...agents].sort(),
    channels: [...channels].sort(),
  };
}

export function dialogChannels(messages: readonly DialogMessage[]): string[] {
  return dialogSummary(messages).channels;
}

export function formatDialogStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  }).format(date);
}

/** The permanent plain-text transcript, for copy/export. Never turns message text into HTML/Markdown. */
export function dialogPlainText(messages: readonly DialogMessage[], heading?: string): string {
  const blocks = messages.map((message) => {
    const channel = dialogChannelOf(message);
    const badges = [channel, message.type === "ping" ? message.kind : "log"];
    if (message.type === "ping") badges.push(message.read ? "read" : "unread");
    if (message.ticket) badges.push(`ticket ${message.ticket}`);
    return `${formatDialogStamp(message.createdAt)} · ${message.from} -> ${message.to} · ${badges.join(" · ")}\n${message.message}`;
  });
  return `${heading ? `${heading}\n\n` : ""}${blocks.join("\n\n")}\n`;
}

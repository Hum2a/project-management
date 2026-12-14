import { boardAgentKey } from "./board.ts";
import { priorityLabel, priorityNumber } from "./issue-query.ts";

/**
 * Native "projects" tickets (PRJ-<n>).
 *
 * These live beside Linear and GitHub rows in the same `issues` table with
 * `source_kind = 'projects'`, so lists, filters, project pages and the
 * blockers report include them without special cases. This module is the
 * pure validation layer; the worker owns SQL.
 *
 * Agent keys are the board keys (canonical, mudkip → grok, turtwig → muse).
 * The brief's list is grok, muse, dot, claude, antigravity, masterb8er,
 * bgr8m8, adens-bot, slopbot, lifesmart-junior, persona-bot and humza;
 * `opencode` is also accepted because it already holds board tokens and a
 * ticket created with no agent defaults to the token's agent.
 */

export const TICKET_AGENTS = [
  "grok",
  "muse",
  "dot",
  "claude",
  "antigravity",
  "masterb8er",
  "bgr8m8",
  "adens-bot",
  "slopbot",
  "lifesmart-junior",
  "persona-bot",
  "opencode",
  "humza",
] as const;

export const TICKET_STATUSES = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "cancelled",
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** How a native status is mirrored into the shared issue columns. */
export const TICKET_STATE: Record<TicketStatus, { stateName: string; stateType: string }> = {
  backlog: { stateName: "Backlog", stateType: "backlog" },
  todo: { stateName: "Todo", stateType: "unstarted" },
  in_progress: { stateName: "In Progress", stateType: "started" },
  in_review: { stateName: "In Review", stateType: "started" },
  done: { stateName: "Done", stateType: "completed" },
  cancelled: { stateName: "Cancelled", stateType: "canceled" },
};

export const TICKET_LIMITS = {
  title: 200,
  body: 20_000,
  comment: 8_000,
  project: 120,
  refs: 20,
  refLength: 200,
  payloadBytes: 64_000,
  listDefault: 50,
  listMax: 200,
} as const;

/** Repos the importer and the API never create tickets for. */
export function ticketRepoExcluded(repo: string | null | undefined): boolean {
  if (!repo) return false;
  const lower = repo.trim().toLowerCase();
  return lower === "hum2a/26" || lower.split("/")[1]?.includes("buzzer") === true;
}

export type TicketResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 401 | 403 | 404; error: string };

export interface TicketDraft {
  title: string;
  body: string;
  /** Assigned agent. Defaults to the token's agent. */
  agent: string;
  /** Creator is always the token's agent, never taken from the body. */
  creatorAgent: string;
  project: string | null;
  repo: string | null;
  status: TicketStatus;
  priority: number;
  blockedBy: string[];
  blocks: string[];
}

export interface TicketPatch {
  title?: string;
  body?: string;
  agent?: string;
  project?: string | null;
  repo?: string | null;
  status?: TicketStatus;
  priority?: number;
  /** Present (possibly empty) replaces that side's links; absent leaves them. */
  blockedBy?: string[];
  blocks?: string[];
  /** Echoed back so the worker can reject changing the creator. */
  creatorAgent?: string;
}

export interface TicketListQuery {
  agent: string | null;
  project: string | null;
  status: TicketStatus | null;
  blocked: boolean | null;
  limit: number;
  offset: number;
}

export function ticketAgentKey(name: string | null | undefined): string | null {
  const key = boardAgentKey(name);
  if (!key) return null;
  return (TICKET_AGENTS as readonly string[]).includes(key) ? key : null;
}

/** `todo`, `in progress`, `in-review`, `canceled` and friends → canonical status. */
export function parseTicketStatus(value: unknown): TicketStatus | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "canceled") return "cancelled";
  if (key === "inprogress") return "in_progress";
  if (key === "inreview" || key === "review") return "in_review";
  if (key === "completed" || key === "closed") return "done";
  if (key === "open" || key === "unstarted") return "todo";
  return (TICKET_STATUSES as readonly string[]).includes(key) ? (key as TicketStatus) : null;
}

export function statusFromState(stateName: string | null, stateType: string | null): TicketStatus {
  const name = (stateName ?? "").toLowerCase();
  if (name.includes("review")) return "in_review";
  if (name.includes("progress")) return "in_progress";
  if (name.includes("backlog")) return "backlog";
  if (name.includes("cancel")) return "cancelled";
  if (name.includes("done")) return "done";
  if (name.includes("todo")) return "todo";
  if (stateType === "completed") return "done";
  if (stateType === "canceled") return "cancelled";
  if (stateType === "started") return "in_progress";
  if (stateType === "backlog") return "backlog";
  return "todo";
}

/** 0–4, or none/urgent/high/medium/low, or a GitHub-style P0–P4 label value (P0 urgent, P1 high, P2 medium, P3/P4 low). */
export function parseTicketPriority(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && value <= 4 ? value : null;
  }
  if (typeof value !== "string") return null;
  const raw = value.trim();
  const pLabel = /^p([0-4])$/i.exec(raw);
  if (pLabel?.[1]) return Math.min(4, Number(pLabel[1]) + 1);
  return priorityNumber(raw);
}

export { priorityLabel as ticketPriorityLabel };

/** `PRJ-12` (any case, optional `projects:` prefix) → 12. */
export function parseTicketKey(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(?:projects:)?prj-(\d+)$/i.exec(value.trim());
  if (!match?.[1]) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function ticketKey(number: number): string {
  return `PRJ-${number}`;
}

export type ParsedTicketRef =
  | { kind: "native"; number: number }
  | { kind: "linear"; identifier: string }
  | { kind: "github"; repo: string; number: number }
  | { kind: "id"; id: string };

/**
 * Classify a blocked-by / blocks reference. Accepts `PRJ-1`, `MUD-12`,
 * `linear:MUD-12`, `github:Hum2a/playground#12`, `Hum2a/playground#12`, a
 * GitHub issue/pull URL, or an internal row id.
 */
export function parseTicketRef(value: string): ParsedTicketRef | null {
  const raw = value.trim();
  if (!raw || raw.length > TICKET_LIMITS.refLength) return null;
  const native = parseTicketKey(raw);
  if (native != null) return { kind: "native", number: native };
  const linear = /^linear:([A-Za-z][A-Za-z0-9]*-\d+)$/i.exec(raw);
  if (linear?.[1]) return { kind: "linear", identifier: linear[1].toUpperCase() };
  const githubUrl = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d+)/i.exec(raw);
  if (githubUrl?.[1] && githubUrl[2]) return { kind: "github", repo: githubUrl[1], number: Number(githubUrl[2]) };
  const github = /^(?:github:)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/i.exec(raw);
  if (github?.[1] && github[2]) return { kind: "github", repo: github[1], number: Number(github[2]) };
  const bare = /^([A-Za-z][A-Za-z0-9]*-\d+)$/.exec(raw);
  if (bare?.[1]) return { kind: "linear", identifier: bare[1].toUpperCase() };
  if (/^[A-Za-z0-9][A-Za-z0-9_.:/#-]*$/.test(raw)) return { kind: "id", id: raw };
  return null;
}

/** `Hum2a/playground`, a repo URL, or an issue/pull URL → `Hum2a/playground`. */
export function repoFromInput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  if (!raw) return null;
  const url = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/.*)?$/i.exec(raw);
  if (url?.[1]) return url[1];
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) return raw;
  return null;
}

function recordOf(input: unknown): Record<string, unknown> | null {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

function parseTitle(value: unknown): TicketResult<string> {
  if (typeof value !== "string") return { ok: false, status: 400, error: "title is required" };
  const title = value.trim();
  if (title.length < 1 || title.length > TICKET_LIMITS.title) {
    return { ok: false, status: 400, error: `title must be 1-${TICKET_LIMITS.title} characters` };
  }
  return { ok: true, value: title };
}

function parseBody(value: unknown): TicketResult<string> {
  if (value == null) return { ok: true, value: "" };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid body" };
  if (value.length > TICKET_LIMITS.body) {
    return { ok: false, status: 400, error: `body must be at most ${TICKET_LIMITS.body} characters` };
  }
  return { ok: true, value };
}

function parseRefs(value: unknown, field: string): TicketResult<string[]> {
  if (value == null) return { ok: true, value: [] };
  const items = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(items)) return { ok: false, status: 400, error: `invalid ${field}` };
  if (items.length > TICKET_LIMITS.refs) return { ok: false, status: 400, error: `too many ${field}` };
  const refs: string[] = [];
  for (const item of items) {
    if (typeof item !== "string" || !parseTicketRef(item)) {
      return { ok: false, status: 400, error: `invalid ${field} reference: ${String(item).slice(0, 60)}` };
    }
    const ref = item.trim();
    if (!refs.includes(ref)) refs.push(ref);
  }
  return { ok: true, value: refs };
}

function parseProject(value: unknown): TicketResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid project" };
  const project = value.trim();
  if (!project) return { ok: true, value: null };
  if (project.length > TICKET_LIMITS.project) return { ok: false, status: 400, error: "invalid project" };
  return { ok: true, value: project };
}

function parseRepo(record: Record<string, unknown>): TicketResult<string | null> {
  const raw = record.repo ?? record.repoUrl ?? record.repo_url;
  if (raw == null || raw === "") return { ok: true, value: null };
  const repo = repoFromInput(raw);
  if (!repo) return { ok: false, status: 400, error: "invalid repo" };
  if (ticketRepoExcluded(repo)) return { ok: false, status: 400, error: "that repo is excluded" };
  return { ok: true, value: repo };
}

/** Only `title` is required. The assigned agent defaults to the token's agent. */
export function parseTicketCreate(input: unknown, tokenAgent: string): TicketResult<TicketDraft> {
  const creatorAgent = ticketAgentKey(tokenAgent);
  if (!creatorAgent) return { ok: false, status: 401, error: "unauthorized" };
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };

  const title = parseTitle(record.title);
  if (!title.ok) return title;
  const body = parseBody(record.body ?? record.description);
  if (!body.ok) return body;

  let agent = creatorAgent;
  const agentRaw = record.agent ?? record.agentKey ?? record.assignee;
  if (agentRaw != null && agentRaw !== "") {
    const parsed = ticketAgentKey(typeof agentRaw === "string" ? agentRaw : "");
    if (!parsed) return { ok: false, status: 400, error: "unknown agent" };
    agent = parsed;
  }

  const project = parseProject(record.project ?? record.projectId);
  if (!project.ok) return project;
  const repo = parseRepo(record);
  if (!repo.ok) return repo;

  let status: TicketStatus = "todo";
  if (record.status != null && record.status !== "") {
    const parsed = parseTicketStatus(record.status);
    if (!parsed) return { ok: false, status: 400, error: "invalid status" };
    status = parsed;
  }

  let priority = 0;
  if (record.priority != null && record.priority !== "") {
    const parsed = parseTicketPriority(record.priority);
    if (parsed == null) return { ok: false, status: 400, error: "invalid priority" };
    priority = parsed;
  }

  const blockedBy = parseRefs(record.blockedBy ?? record.blocked_by, "blockedBy");
  if (!blockedBy.ok) return blockedBy;
  const blocks = parseRefs(record.blocks, "blocks");
  if (!blocks.ok) return blocks;

  return {
    ok: true,
    value: {
      title: title.value,
      body: body.value,
      agent,
      creatorAgent,
      project: project.value,
      repo: repo.value,
      status,
      priority,
      blockedBy: blockedBy.value,
      blocks: blocks.value,
    },
  };
}

export function parseTicketPatch(input: unknown, tokenAgent: string): TicketResult<TicketPatch> {
  if (!ticketAgentKey(tokenAgent)) return { ok: false, status: 401, error: "unauthorized" };
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };
  const patch: TicketPatch = {};

  if ("title" in record) {
    const title = parseTitle(record.title);
    if (!title.ok) return title;
    patch.title = title.value;
  }
  if ("body" in record || "description" in record) {
    const body = parseBody(record.body ?? record.description);
    if (!body.ok) return body;
    patch.body = body.value;
  }
  const agentRaw = record.agent ?? record.agentKey ?? record.assignee;
  if (agentRaw != null) {
    const parsed = ticketAgentKey(typeof agentRaw === "string" ? agentRaw : "");
    if (!parsed) return { ok: false, status: 400, error: "unknown agent" };
    patch.agent = parsed;
  }
  if ("project" in record || "projectId" in record) {
    const project = parseProject(record.project ?? record.projectId);
    if (!project.ok) return project;
    patch.project = project.value;
  }
  if ("repo" in record || "repoUrl" in record || "repo_url" in record) {
    const repo = parseRepo(record);
    if (!repo.ok) return repo;
    patch.repo = repo.value;
  }
  if (record.status != null) {
    const parsed = parseTicketStatus(record.status);
    if (!parsed) return { ok: false, status: 400, error: "invalid status" };
    patch.status = parsed;
  }
  if (record.priority != null) {
    const parsed = parseTicketPriority(record.priority);
    if (parsed == null) return { ok: false, status: 400, error: "invalid priority" };
    patch.priority = parsed;
  }
  if ("blockedBy" in record || "blocked_by" in record) {
    const blockedBy = parseRefs(record.blockedBy ?? record.blocked_by, "blockedBy");
    if (!blockedBy.ok) return blockedBy;
    patch.blockedBy = blockedBy.value;
  }
  if ("blocks" in record) {
    const blocks = parseRefs(record.blocks, "blocks");
    if (!blocks.ok) return blocks;
    patch.blocks = blocks.value;
  }
  const creatorRaw = record.creatorAgent ?? record.creator;
  if (creatorRaw != null) {
    const parsed = ticketAgentKey(typeof creatorRaw === "string" ? creatorRaw : "");
    if (!parsed) return { ok: false, status: 400, error: "unknown agent" };
    patch.creatorAgent = parsed;
  }
  if (Object.keys(patch).length === 0) return { ok: false, status: 400, error: "nothing to update" };
  return { ok: true, value: patch };
}

export function parseTicketComment(input: unknown, tokenAgent: string): TicketResult<{ body: string; authorAgent: string }> {
  const authorAgent = ticketAgentKey(tokenAgent);
  if (!authorAgent) return { ok: false, status: 401, error: "unauthorized" };
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };
  const authorRaw = record.authorAgent ?? record.author;
  if (authorRaw != null) {
    const requested = ticketAgentKey(typeof authorRaw === "string" ? authorRaw : "");
    if (!requested) return { ok: false, status: 400, error: "unknown agent" };
    if (requested !== authorAgent) return { ok: false, status: 403, error: "token cannot act as another agent" };
  }
  if (typeof record.body !== "string") return { ok: false, status: 400, error: "invalid body" };
  const body = record.body.trim();
  if (body.length < 1 || body.length > TICKET_LIMITS.comment) {
    return { ok: false, status: 400, error: `comment must be 1-${TICKET_LIMITS.comment} characters` };
  }
  return { ok: true, value: { body, authorAgent } };
}

export function parseTicketListQuery(input: {
  agent?: string | null;
  project?: string | null;
  status?: string | null;
  blocked?: string | null;
  limit?: string | null;
  offset?: string | null;
}): TicketResult<TicketListQuery> {
  let agent: string | null = null;
  const agentRaw = input.agent?.trim() ?? "";
  if (agentRaw) {
    agent = ticketAgentKey(agentRaw);
    if (!agent) return { ok: false, status: 400, error: "unknown agent" };
  }
  const project = input.project?.trim() || null;
  if (project && project.length > TICKET_LIMITS.project) return { ok: false, status: 400, error: "invalid project" };
  let status: TicketStatus | null = null;
  const statusRaw = input.status?.trim() ?? "";
  if (statusRaw) {
    status = parseTicketStatus(statusRaw);
    if (!status) return { ok: false, status: 400, error: "invalid status" };
  }
  let blocked: boolean | null = null;
  const blockedRaw = input.blocked?.trim().toLowerCase() ?? "";
  if (blockedRaw) {
    if (blockedRaw === "1" || blockedRaw === "true") blocked = true;
    else if (blockedRaw === "0" || blockedRaw === "false") blocked = false;
    else return { ok: false, status: 400, error: "invalid blocked" };
  }
  let limit: number = TICKET_LIMITS.listDefault;
  const limitRaw = input.limit?.trim() ?? "";
  if (limitRaw) {
    if (!/^\d+$/.test(limitRaw)) return { ok: false, status: 400, error: "invalid limit" };
    limit = Math.min(TICKET_LIMITS.listMax, Number(limitRaw));
    if (limit < 1) return { ok: false, status: 400, error: "invalid limit" };
  }
  let offset = 0;
  const offsetRaw = input.offset?.trim() ?? "";
  if (offsetRaw) {
    if (!/^\d+$/.test(offsetRaw)) return { ok: false, status: 400, error: "invalid offset" };
    offset = Number(offsetRaw);
  }
  return { ok: true, value: { agent, project, status, blocked, limit, offset } };
}

/** Labels mirrored into `issues.labels` so label filters keep working. */
export function ticketLabels(agent: string, blocked: boolean): { id: string; name: string }[] {
  const labels = [{ id: `projects:label:agent:${agent}`, name: `agent:${agent}` }];
  if (blocked) labels.push({ id: "projects:label:blocked", name: "blocked" });
  return labels;
}

export interface PendingImportDraft {
  title: string;
  body: string;
  agent: string | null;
  status: TicketStatus;
  priority: number;
  blocked: boolean;
}

/** Map a cached `linear-pending` GitHub issue onto native ticket fields. */
export function pendingImportDraft(row: {
  title: string;
  body: string | null;
  state: string | null;
  labels: readonly string[];
  agentKey: string | null;
}): PendingImportDraft {
  const labels = row.labels.map((label) => label.toLowerCase());
  let agent = ticketAgentKey(row.agentKey);
  if (!agent) {
    const label = labels.find((item) => item.startsWith("agent:"));
    agent = label ? ticketAgentKey(label.slice("agent:".length)) : null;
  }
  let status: TicketStatus = "todo";
  if ((row.state ?? "").toLowerCase() === "closed") status = "done";
  else if (labels.includes("status:in-review")) status = "in_review";
  else if (labels.includes("status:claimed") || labels.includes("status:in-progress")) status = "in_progress";
  else if (labels.includes("status:backlog")) status = "backlog";
  let priority = 0;
  for (const label of labels) {
    if (label.startsWith("priority:")) {
      const parsed = parseTicketPriority(label.slice("priority:".length));
      if (parsed != null) priority = parsed;
    }
  }
  const blocked = labels.includes("blocked") || labels.includes("status:blocked");
  return {
    title: row.title.trim().slice(0, TICKET_LIMITS.title) || "Untitled",
    body: (row.body ?? "").slice(0, TICKET_LIMITS.body),
    agent,
    status,
    priority,
    blocked,
  };
}

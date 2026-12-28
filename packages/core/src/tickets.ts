import { isTicketCategory, isTicketType, ticketCategory, type TicketCategory, type TicketType } from "./ticket-types.ts";
import {
  TICKET_EFFORT_LIMITS,
  parseEffortHoursValue,
  parseTicketComplexity,
  parseTicketDifficulty,
  parseTicketTShirtSize,
  parseTicketUncertainty,
  type TicketComplexity,
  type TicketDifficulty,
  type TicketTShirtSize,
  type TicketUncertainty,
} from "./ticket-effort.ts";
import { boardAgentKey } from "./board.ts";
import { parseUpdatedRange } from "./fieldsets.ts";
import { parseExpectedUpdatedAt } from "./idempotency.ts";
import { priorityLabel, priorityNumber } from "./issue-query.ts";

/**
 * Native "projects" tickets (PRJ-<n>).
 *
 * These live beside Linear and GitHub rows in the same `issues` table with
 * `source_kind = 'projects'`, so lists, filters, project pages and the
 * blockers report include them without special cases. This module is the
 * pure validation layer; the worker owns SQL.
 *
 * Agent keys are the board keys (canonical, mudkip → grok, turtwig → muse, hermes → tepig).
 * The brief's list is grok, muse, dot, claude, antigravity, masterb8er,
 * bgr8m8, adens-bot, slopbot, lifesmart-junior, persona-bot and humza;
 * `opencode` and `tepig` (Hermes, one-week trial from 2026-12-20) are also
 * accepted because they hold board tokens and a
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
  "tepig",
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
  labels: 12,
  labelLength: 40,
  links: 20,
  linkTitle: 200,
  linkUrl: 2_000,
  estimate: 1_000,
  bulkKeys: 50,
  importTickets: 100,
  payloadBytes: 64_000,
  importPayloadBytes: 256_000,
  listDefault: 50,
  listMax: 200,
  exportMax: 1_000,
} as const;

/** An external link attached to a ticket (PR, doc, dashboard…). */
export interface TicketLink {
  url: string;
  title: string | null;
}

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
  type: TicketType;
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
  /** Free-form labels, beside the mirrored `agent:` / `blocked` labels. */
  labels: string[];
  /** `YYYY-MM-DD`, or null. */
  dueDate: string | null;
  estimate: number | null;
  /** Effort & scope fields (optional). */
  difficulty: TicketDifficulty | null;
  estimatedHours: number | null;
  actualHours: number | null;
  complexity: TicketComplexity | null;
  tShirtSize: TicketTShirtSize | null;
  uncertainty: TicketUncertainty | null;
  effortNotes: string | null;
  /** Parent ticket reference (sub-tickets), or null. */
  parent: string | null;
  related: string[];
  duplicateOf: string | null;
  links: TicketLink[];
  /** Extra watchers; creator and assignee always watch. */
  watchers: string[];
}

export interface TicketPatch {
  type?: TicketType;
  title?: string;
  body?: string;
  /** Null unassigns the ticket. */
  agent?: string | null;
  project?: string | null;
  repo?: string | null;
  status?: TicketStatus;
  priority?: number;
  /** Present (possibly empty) replaces that side's links; absent leaves them. */
  blockedBy?: string[];
  blocks?: string[];
  /** Replace-semantics, like blockedBy. */
  labels?: string[];
  dueDate?: string | null;
  estimate?: number | null;
  difficulty?: TicketDifficulty | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  complexity?: TicketComplexity | null;
  tShirtSize?: TicketTShirtSize | null;
  uncertainty?: TicketUncertainty | null;
  effortNotes?: string | null;
  parent?: string | null;
  related?: string[];
  duplicateOf?: string | null;
  links?: TicketLink[];
  watchers?: string[];
  archived?: boolean;
  /** Echoed back so the worker can reject changing the creator. */
  creatorAgent?: string;
  /**
   * Optimistic-concurrency precondition (PRJ-628): the `updatedAt` the
   * client last read. The worker rejects the PATCH with 409 when the
   * ticket has moved on. Not itself an update field.
   */
  expectedUpdatedAt?: string;
}

export type TicketSort = "updated" | "created" | "priority" | "due" | "title" | "difficulty" | "estimatedHours";
export type TicketVisibility = "hide" | "only" | "all";

export interface TicketListQuery {
  agent: string | null;
  project: string | null;
  status: TicketStatus | null;
  blocked: boolean | null;
  /** Free-text search over key, title and body. */
  q: string | null;
  label: string | null;
  creator: string | null;
  watcher: string | null;
  category?: TicketCategory | null;
  type: TicketType | null;
  priority: number | null;
  difficulty?: TicketDifficulty | null;
  tShirtSize?: TicketTShirtSize | null;
  complexity?: TicketComplexity | null;
  uncertainty?: TicketUncertainty | null;
  overdue: boolean | null;
  archived: TicketVisibility;
  deleted: TicketVisibility;
  /** ISO instant; `updated_at >= updatedSince` (PRJ-632). Optional for older callers. */
  updatedSince?: string | null;
  /** ISO instant; `updated_at < updatedBefore` (exclusive). */
  updatedBefore?: string | null;
  sort: TicketSort;
  order: "asc" | "desc";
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
  | { kind: "linear"; identifier: string; workspace?: string; display?: boolean }
  | { kind: "github"; repo: string; number: number }
  | { kind: "id"; id: string };

/**
 * Classify a blocked-by / blocks reference. Accepts `PRJ-1`, `MUD-12`,
 * `linear:MUD-12`, `linear:lifesmart:ENG-15`, `github:Hum2a/playground#12`,
 * `Hum2a/playground#12`, a GitHub issue/pull URL, or an internal row id.
 */
export function parseTicketRef(value: string): ParsedTicketRef | null {
  const raw = value.trim();
  if (!raw || raw.length > TICKET_LIMITS.refLength) return null;
  const native = parseTicketKey(raw);
  if (native != null) return { kind: "native", number: native };
  const workspaceLinear = /^linear:([a-z0-9][a-z0-9-]*):([A-Za-z][A-Za-z0-9]*-\d+)$/i.exec(raw);
  if (workspaceLinear?.[1] && workspaceLinear[2]) {
    return { kind: "linear", identifier: workspaceLinear[2].toUpperCase(), workspace: workspaceLinear[1].toLowerCase() };
  }
  const linear = /^linear:([A-Za-z][A-Za-z0-9]*-\d+)$/i.exec(raw);
  if (linear?.[1]) return { kind: "linear", identifier: linear[1].toUpperCase(), display: true };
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

/** Labels the system mirrors itself; user labels may not shadow them. */
const RESERVED_LABEL = /^(agent:|status:|priority:|blocked$|linear-pending$)/i;

export function parseTicketLabels(value: unknown): TicketResult<string[]> {
  if (value == null) return { ok: true, value: [] };
  const items = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(items)) return { ok: false, status: 400, error: "invalid labels" };
  if (items.length > TICKET_LIMITS.labels) return { ok: false, status: 400, error: "too many labels" };
  const labels: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") return { ok: false, status: 400, error: "invalid label" };
    const label = item.trim().replace(/\s+/g, " ");
    if (!label) continue;
    if (label.length > TICKET_LIMITS.labelLength || !/^[A-Za-z0-9][A-Za-z0-9 _.\/-]*$/.test(label)) {
      return { ok: false, status: 400, error: `invalid label: ${label.slice(0, 60)}` };
    }
    if (RESERVED_LABEL.test(label)) {
      return { ok: false, status: 400, error: `label is reserved: ${label.slice(0, 60)}` };
    }
    if (!labels.some((existing) => existing.toLowerCase() === label.toLowerCase())) labels.push(label);
  }
  return { ok: true, value: labels };
}

/** `YYYY-MM-DD` (an ISO datetime's date part is accepted too). */
export function parseTicketDueDate(value: unknown): TicketResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid dueDate" };
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value.trim());
  if (!match) return { ok: false, status: 400, error: "dueDate must be YYYY-MM-DD" };
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return { ok: false, status: 400, error: "dueDate must be a real date" };
  }
  return { ok: true, value: `${year}-${month}-${day}` };
}

export function parseTicketEstimate(value: unknown): TicketResult<number | null> {
  if (value == null || value === "") return { ok: true, value: null };
  const parsed = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < 0 || parsed > TICKET_LIMITS.estimate) {
    return { ok: false, status: 400, error: `estimate must be an integer 0-${TICKET_LIMITS.estimate}` };
  }
  return { ok: true, value: parsed };
}

function parseEffortEnumField<T extends string>(
  value: unknown,
  parser: (v: unknown) => T | null,
  field: string,
): TicketResult<T | null> {
  if (value == null || value === "") return { ok: true, value: null };
  const parsed = parser(value);
  if (!parsed) return { ok: false, status: 400, error: `invalid ${field}` };
  return { ok: true, value: parsed };
}

function parseEffortNotes(value: unknown): TicketResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, status: 400, error: "invalid effortNotes" };
  const trimmed = value.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > TICKET_EFFORT_LIMITS.notes) {
    return { ok: false, status: 400, error: `effortNotes must be at most ${TICKET_EFFORT_LIMITS.notes} characters` };
  }
  return { ok: true, value: trimmed };
}

/** One optional ticket reference (parent, duplicateOf); null/"" clears it. */
function parseSingleRef(value: unknown, field: string): TicketResult<string | null> {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || !parseTicketRef(value)) {
    return { ok: false, status: 400, error: `invalid ${field} reference` };
  }
  return { ok: true, value: value.trim() };
}

export function parseTicketLinks(value: unknown): TicketResult<TicketLink[]> {
  if (value == null) return { ok: true, value: [] };
  if (!Array.isArray(value)) return { ok: false, status: 400, error: "invalid links" };
  if (value.length > TICKET_LIMITS.links) return { ok: false, status: 400, error: "too many links" };
  const links: TicketLink[] = [];
  for (const item of value) {
    const record = typeof item === "string" ? { url: item } : recordOf(item);
    const url = typeof record?.url === "string" ? record.url.trim() : "";
    if (!url || url.length > TICKET_LIMITS.linkUrl || !/^https?:\/\/\S+$/.test(url)) {
      return { ok: false, status: 400, error: `invalid link url: ${url.slice(0, 60)}` };
    }
    let title: string | null = null;
    if (record && "title" in record && record.title != null && record.title !== "") {
      if (typeof record.title !== "string" || record.title.trim().length > TICKET_LIMITS.linkTitle) {
        return { ok: false, status: 400, error: "invalid link title" };
      }
      title = record.title.trim();
    }
    if (!links.some((link) => link.url === url)) links.push({ url, title });
  }
  return { ok: true, value: links };
}

export function parseTicketWatchers(value: unknown): TicketResult<string[]> {
  if (value == null) return { ok: true, value: [] };
  const items = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(items)) return { ok: false, status: 400, error: "invalid watchers" };
  const watchers: string[] = [];
  for (const item of items) {
    const key = typeof item === "string" ? ticketAgentKey(item.trim()) : null;
    if (!key) return { ok: false, status: 400, error: `unknown watcher agent: ${String(item).slice(0, 60)}` };
    if (!watchers.includes(key)) watchers.push(key);
  }
  return { ok: true, value: watchers };
}

/** `@muse`, `@turtwig`… in a comment body → canonical agent keys. */
export function ticketMentions(body: string): string[] {
  const mentions: string[] = [];
  for (const match of body.matchAll(/@([A-Za-z][A-Za-z0-9-]*)/g)) {
    const key = match[1] ? ticketAgentKey(match[1]) : null;
    if (key && !mentions.includes(key)) mentions.push(key);
  }
  return mentions;
}

/** `title` and `type` are required. The assigned agent defaults to the token's agent. */
export function parseTicketCreate(input: unknown, tokenAgent: string): TicketResult<TicketDraft> {
  const creatorAgent = ticketAgentKey(tokenAgent);
  if (!creatorAgent) return { ok: false, status: 401, error: "unauthorized" };
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };

  const title = parseTitle(record.title);
  if (!title.ok) return title;
  if (!isTicketType(record.type)) return { ok: false, status: 400, error: "A valid ticket type is required. Use GET /api/tickets/types for allowed IDs." };
  if ("category" in record && record.category !== ticketCategory(record.type)) {
    return { ok: false, status: 400, error: `${record.type} belongs to category ${ticketCategory(record.type)}` };
  }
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
  const labels = parseTicketLabels(record.labels);
  if (!labels.ok) return labels;
  const dueDate = parseTicketDueDate(record.dueDate ?? record.due_date ?? record.due);
  if (!dueDate.ok) return dueDate;
  const estimate = parseTicketEstimate(record.estimate);
  if (!estimate.ok) return estimate;
  const difficulty = parseEffortEnumField(record.difficulty, parseTicketDifficulty, "difficulty");
  if (!difficulty.ok) return difficulty;
  const estimatedHours = parseEffortHoursValue(record.estimatedHours ?? record.estimated_hours, "estimatedHours");
  if (!estimatedHours.ok) return estimatedHours;
  const actualHours = parseEffortHoursValue(record.actualHours ?? record.actual_hours, "actualHours");
  if (!actualHours.ok) return actualHours;
  const complexity = parseEffortEnumField(record.complexity, parseTicketComplexity, "complexity");
  if (!complexity.ok) return complexity;
  const tShirtSize = parseEffortEnumField(record.tShirtSize ?? record.tshirt_size ?? record.size, parseTicketTShirtSize, "tShirtSize");
  if (!tShirtSize.ok) return tShirtSize;
  const uncertainty = parseEffortEnumField(record.uncertainty, parseTicketUncertainty, "uncertainty");
  if (!uncertainty.ok) return uncertainty;
  const effortNotes = parseEffortNotes(record.effortNotes ?? record.effort_notes);
  if (!effortNotes.ok) return effortNotes;
  const parent = parseSingleRef(record.parent, "parent");
  if (!parent.ok) return parent;
  const related = parseRefs(record.related, "related");
  if (!related.ok) return related;
  const duplicateOf = parseSingleRef(record.duplicateOf ?? record.duplicate_of, "duplicateOf");
  if (!duplicateOf.ok) return duplicateOf;
  const links = parseTicketLinks(record.links);
  if (!links.ok) return links;
  const watchers = parseTicketWatchers(record.watchers);
  if (!watchers.ok) return watchers;

  return {
    ok: true,
    value: {
      type: record.type,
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
      labels: labels.value,
      dueDate: dueDate.value,
      estimate: estimate.value,
      difficulty: difficulty.value,
      estimatedHours: estimatedHours.value,
      actualHours: actualHours.value,
      complexity: complexity.value,
      tShirtSize: tShirtSize.value,
      uncertainty: uncertainty.value,
      effortNotes: effortNotes.value,
      parent: parent.value,
      related: related.value,
      duplicateOf: duplicateOf.value,
      links: links.value,
      watchers: watchers.value,
    },
  };
}

export function parseTicketPatch(input: unknown, tokenAgent: string): TicketResult<TicketPatch> {
  if (!ticketAgentKey(tokenAgent)) return { ok: false, status: 401, error: "unauthorized" };
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };
  const patch: TicketPatch = {};
  if ("category" in record && (!isTicketType(record.type) || ticketCategory(record.type) !== record.category)) {
    return { ok: false, status: 400, error: "category must accompany a matching type" };
  }
  if ("type" in record) {
    if (!isTicketType(record.type)) return { ok: false, status: 400, error: "invalid ticket type" };
    patch.type = record.type;
  }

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
  const agentRaw = "agent" in record ? record.agent : "agentKey" in record ? record.agentKey : record.assignee;
  if (agentRaw === null) {
    patch.agent = null;
  } else if (agentRaw != null) {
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
  if ("labels" in record) {
    const labels = parseTicketLabels(record.labels);
    if (!labels.ok) return labels;
    patch.labels = labels.value;
  }
  if ("dueDate" in record || "due_date" in record || "due" in record) {
    const dueDate = parseTicketDueDate(record.dueDate ?? record.due_date ?? record.due);
    if (!dueDate.ok) return dueDate;
    patch.dueDate = dueDate.value;
  }
  if ("estimate" in record) {
    const estimate = parseTicketEstimate(record.estimate);
    if (!estimate.ok) return estimate;
    patch.estimate = estimate.value;
  }
  if ("difficulty" in record) {
    const difficulty = parseEffortEnumField(record.difficulty, parseTicketDifficulty, "difficulty");
    if (!difficulty.ok) return difficulty;
    patch.difficulty = difficulty.value;
  }
  if ("estimatedHours" in record || "estimated_hours" in record) {
    const estimatedHours = parseEffortHoursValue(record.estimatedHours ?? record.estimated_hours, "estimatedHours");
    if (!estimatedHours.ok) return estimatedHours;
    patch.estimatedHours = estimatedHours.value;
  }
  if ("actualHours" in record || "actual_hours" in record) {
    const actualHours = parseEffortHoursValue(record.actualHours ?? record.actual_hours, "actualHours");
    if (!actualHours.ok) return actualHours;
    patch.actualHours = actualHours.value;
  }
  if ("complexity" in record) {
    const complexity = parseEffortEnumField(record.complexity, parseTicketComplexity, "complexity");
    if (!complexity.ok) return complexity;
    patch.complexity = complexity.value;
  }
  if ("tShirtSize" in record || "tshirt_size" in record || "size" in record) {
    const tShirtSize = parseEffortEnumField(record.tShirtSize ?? record.tshirt_size ?? record.size, parseTicketTShirtSize, "tShirtSize");
    if (!tShirtSize.ok) return tShirtSize;
    patch.tShirtSize = tShirtSize.value;
  }
  if ("uncertainty" in record) {
    const uncertainty = parseEffortEnumField(record.uncertainty, parseTicketUncertainty, "uncertainty");
    if (!uncertainty.ok) return uncertainty;
    patch.uncertainty = uncertainty.value;
  }
  if ("effortNotes" in record || "effort_notes" in record) {
    const effortNotes = parseEffortNotes(record.effortNotes ?? record.effort_notes);
    if (!effortNotes.ok) return effortNotes;
    patch.effortNotes = effortNotes.value;
  }
  if ("parent" in record) {
    const parent = parseSingleRef(record.parent, "parent");
    if (!parent.ok) return parent;
    patch.parent = parent.value;
  }
  if ("related" in record) {
    const related = parseRefs(record.related, "related");
    if (!related.ok) return related;
    patch.related = related.value;
  }
  if ("duplicateOf" in record || "duplicate_of" in record) {
    const duplicateOf = parseSingleRef(record.duplicateOf ?? record.duplicate_of, "duplicateOf");
    if (!duplicateOf.ok) return duplicateOf;
    patch.duplicateOf = duplicateOf.value;
  }
  if ("links" in record) {
    const links = parseTicketLinks(record.links);
    if (!links.ok) return links;
    patch.links = links.value;
  }
  if ("watchers" in record) {
    const watchers = parseTicketWatchers(record.watchers);
    if (!watchers.ok) return watchers;
    patch.watchers = watchers.value;
  }
  if ("archived" in record) {
    if (typeof record.archived !== "boolean") return { ok: false, status: 400, error: "invalid archived" };
    patch.archived = record.archived;
  }
  const creatorRaw = record.creatorAgent ?? record.creator;
  if (creatorRaw != null) {
    const parsed = ticketAgentKey(typeof creatorRaw === "string" ? creatorRaw : "");
    if (!parsed) return { ok: false, status: 400, error: "unknown agent" };
    patch.creatorAgent = parsed;
  }
  if ("expectedUpdatedAt" in record || "expected_updated_at" in record) {
    const expected = parseExpectedUpdatedAt(record.expectedUpdatedAt ?? record.expected_updated_at);
    if (!expected) return { ok: false, status: 400, error: "invalid expectedUpdatedAt" };
    patch.expectedUpdatedAt = expected;
  }
  const updateFields = Object.keys(patch).filter((field) => field !== "expectedUpdatedAt");
  if (updateFields.length === 0) return { ok: false, status: 400, error: "nothing to update" };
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

function parseFlag(value: string | null | undefined, field: string): TicketResult<boolean | null> {
  const raw = value?.trim().toLowerCase() ?? "";
  if (!raw) return { ok: true, value: null };
  if (raw === "1" || raw === "true") return { ok: true, value: true };
  if (raw === "0" || raw === "false") return { ok: true, value: false };
  return { ok: false, status: 400, error: `invalid ${field}` };
}

function parseVisibility(value: string | null | undefined, field: string): TicketResult<TicketVisibility> {
  const raw = value?.trim().toLowerCase() ?? "";
  if (!raw || raw === "0" || raw === "false" || raw === "hide") return { ok: true, value: "hide" };
  if (raw === "1" || raw === "true" || raw === "only") return { ok: true, value: "only" };
  if (raw === "all") return { ok: true, value: "all" };
  return { ok: false, status: 400, error: `invalid ${field}` };
}

export function parseTicketListQuery(
  input: {
    agent?: string | null;
    project?: string | null;
    status?: string | null;
    blocked?: string | null;
    q?: string | null;
    label?: string | null;
    creator?: string | null;
    watcher?: string | null;
    category?: string | null;
    type?: string | null;
    priority?: string | null;
    difficulty?: string | null;
    tShirtSize?: string | null;
    complexity?: string | null;
    uncertainty?: string | null;
    overdue?: string | null;
    archived?: string | null;
    deleted?: string | null;
    updatedSince?: string | null;
    updatedBefore?: string | null;
    sort?: string | null;
    order?: string | null;
    limit?: string | null;
    offset?: string | null;
  },
  maxLimit: number = TICKET_LIMITS.listMax,
): TicketResult<TicketListQuery> {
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
  const blocked = parseFlag(input.blocked, "blocked");
  if (!blocked.ok) return blocked;
  const overdue = parseFlag(input.overdue, "overdue");
  if (!overdue.ok) return overdue;
  const q = input.q?.trim() || null;
  if (q && q.length > 200) return { ok: false, status: 400, error: "invalid q" };
  const label = input.label?.trim() || null;
  if (label && label.length > TICKET_LIMITS.labelLength) return { ok: false, status: 400, error: "invalid label" };
  let creator: string | null = null;
  if (input.creator?.trim()) {
    creator = ticketAgentKey(input.creator);
    if (!creator) return { ok: false, status: 400, error: "unknown creator agent" };
  }
  let watcher: string | null = null;
  if (input.watcher?.trim()) {
    watcher = ticketAgentKey(input.watcher);
    if (!watcher) return { ok: false, status: 400, error: "unknown watcher agent" };
  }
  const type = input.type ?? null;
  if (type !== null && !isTicketType(type)) return { ok: false, status: 400, error: "invalid ticket type" };
  const category = input.category ?? null;
  if (category !== null && !isTicketCategory(category)) return { ok: false, status: 400, error: "invalid ticket category" };
  if (type && category && ticketCategory(type) !== category) return { ok: false, status: 400, error: "type does not belong to category" };
  let priority: number | null = null;
  if (input.priority?.trim()) {
    priority = parseTicketPriority(input.priority.trim());
    if (priority == null) return { ok: false, status: 400, error: "invalid priority" };
  }
  const difficulty = parseEffortEnumField(input.difficulty, parseTicketDifficulty, "difficulty");
  if (!difficulty.ok) return difficulty;
  const tShirtSize = parseEffortEnumField(input.tShirtSize, parseTicketTShirtSize, "tShirtSize");
  if (!tShirtSize.ok) return tShirtSize;
  const complexity = parseEffortEnumField(input.complexity, parseTicketComplexity, "complexity");
  if (!complexity.ok) return complexity;
  const uncertainty = parseEffortEnumField(input.uncertainty, parseTicketUncertainty, "uncertainty");
  if (!uncertainty.ok) return uncertainty;
  const archived = parseVisibility(input.archived, "archived");
  if (!archived.ok) return archived;
  const deleted = parseVisibility(input.deleted, "deleted");
  if (!deleted.ok) return deleted;
  const updated = parseUpdatedRange(input);
  if (!updated.ok) return updated;
  let sort: TicketSort = "updated";
  const sortRaw = input.sort?.trim().toLowerCase() ?? "";
  if (sortRaw) {
    if (sortRaw === "updated" || sortRaw === "created" || sortRaw === "priority" || sortRaw === "due" || sortRaw === "title" || sortRaw === "difficulty" || sortRaw === "estimatedhours") {
      sort = sortRaw === "estimatedhours" ? "estimatedHours" : sortRaw;
    } else return { ok: false, status: 400, error: "invalid sort" };
  }
  let order: "asc" | "desc" = sort === "due" || sort === "title" ? "asc" : "desc";
  const orderRaw = input.order?.trim().toLowerCase() ?? "";
  if (orderRaw) {
    if (orderRaw === "asc" || orderRaw === "desc") order = orderRaw;
    else return { ok: false, status: 400, error: "invalid order" };
  }
  let limit: number = TICKET_LIMITS.listDefault;
  const limitRaw = input.limit?.trim() ?? "";
  if (limitRaw) {
    if (!/^\d+$/.test(limitRaw)) return { ok: false, status: 400, error: "invalid limit" };
    limit = Math.min(maxLimit, Number(limitRaw));
    if (limit < 1) return { ok: false, status: 400, error: "invalid limit" };
  }
  let offset = 0;
  const offsetRaw = input.offset?.trim() ?? "";
  if (offsetRaw) {
    if (!/^\d+$/.test(offsetRaw)) return { ok: false, status: 400, error: "invalid offset" };
    offset = Number(offsetRaw);
  }
  return {
    ok: true,
    value: {
      agent, project, status, blocked: blocked.value, q, label, creator, watcher, category, type, priority,
      difficulty: difficulty.value, tShirtSize: tShirtSize.value, complexity: complexity.value, uncertainty: uncertainty.value,
      overdue: overdue.value, archived: archived.value, deleted: deleted.value,
      updatedSince: updated.value.updatedSince, updatedBefore: updated.value.updatedBefore,
      sort, order, limit, offset,
    },
  };
}

/** Fields a bulk patch may touch; relations and text stay per-ticket. */
const BULK_FIELDS = new Set(["type", "agent", "project", "status", "priority", "labels", "dueDate", "estimate", "difficulty", "estimatedHours", "complexity", "tShirtSize", "uncertainty", "archived"]);

export function parseTicketBulk(
  input: unknown,
  tokenAgent: string,
): TicketResult<{ keys: string[]; patch: TicketPatch; addLabels: string[]; removeLabels: string[] }> {
  const record = recordOf(input);
  if (!record) return { ok: false, status: 400, error: "invalid json" };
  if (!Array.isArray(record.keys) || record.keys.length === 0) {
    return { ok: false, status: 400, error: "keys must be a non-empty array" };
  }
  if (record.keys.length > TICKET_LIMITS.bulkKeys) {
    return { ok: false, status: 400, error: `at most ${TICKET_LIMITS.bulkKeys} keys per bulk update` };
  }
  const keys: string[] = [];
  for (const key of record.keys) {
    if (typeof key !== "string" || parseTicketKey(key) == null) {
      return { ok: false, status: 400, error: `invalid ticket key: ${String(key).slice(0, 60)}` };
    }
    const canonical = ticketKey(parseTicketKey(key)!);
    if (!keys.includes(canonical)) keys.push(canonical);
  }
  // Label add/remove merge per ticket server-side (PRJ-619); `labels` in the
  // patch still replaces outright, so the two styles cannot combine.
  const addLabels = parseTicketLabels(record.addLabels);
  if (!addLabels.ok) return addLabels;
  const removeLabels = parseTicketLabels(record.removeLabels);
  if (!removeLabels.ok) return removeLabels;
  const patchEmpty = record.patch == null
    || (typeof record.patch === "object" && Object.keys(record.patch as object).length === 0);
  const patch = patchEmpty && (addLabels.value.length > 0 || removeLabels.value.length > 0)
    ? { ok: true as const, value: {} as TicketPatch }
    : parseTicketPatch(record.patch, tokenAgent);
  if (!patch.ok) return patch;
  for (const field of Object.keys(patch.value)) {
    if (!BULK_FIELDS.has(field)) {
      return { ok: false, status: 400, error: `bulk update cannot set ${field}; patch tickets individually` };
    }
  }
  if (patch.value.labels && (addLabels.value.length > 0 || removeLabels.value.length > 0)) {
    return { ok: false, status: 400, error: "use either patch.labels or addLabels/removeLabels, not both" };
  }
  if (Object.keys(patch.value).length === 0 && addLabels.value.length === 0 && removeLabels.value.length === 0) {
    return { ok: false, status: 400, error: "bulk update needs a patch, addLabels or removeLabels" };
  }
  return { ok: true, value: { keys, patch: patch.value, addLabels: addLabels.value, removeLabels: removeLabels.value } };
}

/** Import many tickets at once: `{ tickets: [create bodies] }`. */
export function parseTicketImport(
  input: unknown,
  tokenAgent: string,
): TicketResult<{ dryRun: boolean; drafts: (TicketDraft | { error: string })[] }> {
  const record = recordOf(input);
  if (!record || !Array.isArray(record.tickets) || record.tickets.length === 0) {
    return { ok: false, status: 400, error: "tickets must be a non-empty array" };
  }
  if (record.tickets.length > TICKET_LIMITS.importTickets) {
    return { ok: false, status: 400, error: `at most ${TICKET_LIMITS.importTickets} tickets per import` };
  }
  const unknown = Object.keys(record).find((key) => !["tickets", "defaults", "dryRun"].includes(key));
  if (unknown) return { ok: false, status: 400, error: "unknown import field: " + unknown };
  if ("dryRun" in record && typeof record.dryRun !== "boolean") {
    return { ok: false, status: 400, error: "dryRun must be a boolean" };
  }
  const defaults = "defaults" in record ? recordOf(record.defaults) : {};
  const allowed = ["agent", "project", "repo", "status", "priority", "labels", "watchers", "dueDate", "estimate", "difficulty", "estimatedHours", "actualHours", "complexity", "tShirtSize", "uncertainty", "effortNotes"];
  if (!defaults || Object.keys(defaults).some((key) => !allowed.includes(key))) {
    return { ok: false, status: 400, error: "defaults may only contain " + allowed.join(", ") };
  }
  const drafts = record.tickets.map((item) => {
    const row = recordOf(item);
    if (!row) return { error: "each ticket must be an object" };
    const parsed = parseTicketCreate({ ...defaults, ...row }, tokenAgent);
    return parsed.ok ? parsed.value : { error: parsed.error };
  });
  return { ok: true, value: { drafts, dryRun: record.dryRun === true } };
}

/** Labels mirrored into `issues.labels` so label filters keep working. */
export function ticketLabels(
  agent: string | null,
  blocked: boolean,
  custom: readonly string[] = [],
): { id: string; name: string }[] {
  const labels: { id: string; name: string }[] = [];
  if (agent) labels.push({ id: `projects:label:agent:${agent}`, name: `agent:${agent}` });
  if (blocked) labels.push({ id: "projects:label:blocked", name: "blocked" });
  for (const label of custom) {
    labels.push({ id: `projects:label:${label.toLowerCase()}`, name: label });
  }
  return labels;
}

export interface PendingImportDraft {
  title: string;
  body: string;
  agent: string | null;
  status: TicketStatus;
  priority: number;
  blocked: boolean;
  /** GitHub labels that are not agent/status/priority plumbing, kept as-is. */
  labels: string[];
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
  const carried = parseTicketLabels(
    row.labels.filter((label) => !RESERVED_LABEL.test(label.trim())).slice(0, TICKET_LIMITS.labels),
  );
  return {
    title: row.title.trim().slice(0, TICKET_LIMITS.title) || "Untitled",
    body: (row.body ?? "").slice(0, TICKET_LIMITS.body),
    agent,
    status,
    priority,
    blocked,
    labels: carried.ok ? carried.value : [],
  };
}

/**
 * Projects the Linear importer never creates tickets for: the same
 * exclusions as everywhere else (Hum2a/26 and Buzzer), matched on the
 * Linear project name/slug since a Linear issue has no repo.
 */
export function linearProjectExcluded(name: string | null | undefined, slug?: string | null): boolean {
  for (const value of [name, slug]) {
    const lower = (value ?? "").trim().toLowerCase();
    if (!lower) continue;
    if (lower.includes("buzzer")) return true;
    if (lower === "26" || lower === "hum2a/26" || lower === "hum2a-26") return true;
  }
  return false;
}

export interface LinearImportDraft {
  title: string;
  body: string;
  agent: string | null;
  status: TicketStatus;
  priority: number;
  /** Manual blocked label only; relation blocking is recomputed from links. */
  blocked: boolean;
  /** Linear labels that are not agent/status/priority plumbing, kept as-is. */
  labels: string[];
}

/** Map a synced Linear issue onto native ticket fields. */
export function linearImportDraft(row: {
  title: string | null;
  body: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
  labels: readonly string[];
  agentKey: string | null;
}): LinearImportDraft {
  const labels = row.labels.map((label) => label.toLowerCase());
  let agent = ticketAgentKey(row.agentKey);
  if (!agent) {
    const label = labels.find((item) => item.startsWith("agent:"));
    agent = label ? ticketAgentKey(label.slice("agent:".length)) : null;
  }
  const priority =
    row.priority != null && Number.isInteger(row.priority) && row.priority >= 0 && row.priority <= 4
      ? row.priority
      : 0;
  const blocked = labels.some((label) => label === "blocked" || label.startsWith("blocked:"));
  // Carry labels one by one so a single label the native rules reject
  // (colons, over-long names) does not drop the rest.
  const carried: string[] = [];
  for (const label of row.labels) {
    if (carried.length >= TICKET_LIMITS.labels) break;
    if (RESERVED_LABEL.test(label.trim()) || /^blocked:/i.test(label.trim())) continue;
    const parsed = parseTicketLabels([label]);
    if (parsed.ok && parsed.value[0] && !carried.some((item) => item.toLowerCase() === parsed.value[0]!.toLowerCase())) {
      carried.push(parsed.value[0]);
    }
  }
  return {
    title: (row.title ?? "").trim().slice(0, TICKET_LIMITS.title) || "Untitled",
    body: (row.body ?? "").slice(0, TICKET_LIMITS.body),
    agent,
    status: statusFromState(row.stateName, row.stateType),
    priority,
    blocked,
    labels: carried,
  };
}

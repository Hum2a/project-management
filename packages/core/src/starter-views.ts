import { priorityNumber } from "./issue-query.ts";
import type { SavedViewDraft } from "./saved-views.ts";

export interface StarterView extends SavedViewDraft {
  name: string;
  query: string;
  pinned: boolean;
}

/**
 * Curated saved views for a new workspace. Every query is a valid
 * `/api/issues` query string (validated by `validateIssueViewQuery` and
 * exercised by the core tests).
 */
export const STARTER_VIEWS: readonly StarterView[] = [
  {
    name: "Needs Humza",
    query: "agent=humza&state=triage,backlog,unstarted,started&sort=priority&dir=asc",
    icon: null,
    pinned: true,
  },
  {
    name: "Native tickets: todo + backlog",
    query: "source=projects&state=todo,backlog&sort=priority&dir=asc",
    icon: null,
    pinned: true,
  },
  {
    name: "Blocked",
    query: "blocked=1&state=triage,backlog,unstarted,started&sort=priority&dir=asc",
    icon: null,
    pinned: true,
  },
  {
    name: "In review",
    query: "state=review&sort=updated&dir=desc",
    icon: null,
    pinned: true,
  },
  {
    name: "Stale work",
    query: "stale=1&sort=updated&dir=asc",
    icon: null,
    pinned: true,
  },
  {
    name: "Completed last 7 days",
    query: "state=completed&completedRange=7d&sort=completed&dir=desc",
    icon: null,
    pinned: true,
  },
];

const ISSUE_VIEW_PARAMS = new Set([
  "q",
  "agent",
  "notAgent",
  "project",
  "notProject",
  "milestone",
  "notMilestone",
  "state",
  "notState",
  "label",
  "notLabel",
  "priority",
  "notPriority",
  "estimate",
  "notEstimate",
  "team",
  "notTeam",
  "assignee",
  "notAssignee",
  "cycle",
  "notCycle",
  "hasPr",
  "archived",
  "deleted",
  "blocked",
  "stale",
  "from",
  "to",
  "range",
  "tz",
  "completedFrom",
  "completedTo",
  "completedRange",
  "sort",
  "dir",
  "page",
  "limit",
  "pageSize",
  "source",
  "scope",
  "kind",
  "noagent",
  "nopickup",
  "unknownagent",
  "noproject",
]);

const LIST_PARAMS = new Set([
  "agent",
  "notAgent",
  "project",
  "notProject",
  "milestone",
  "notMilestone",
  "state",
  "notState",
  "label",
  "notLabel",
  "team",
  "notTeam",
  "assignee",
  "notAssignee",
  "cycle",
  "notCycle",
]);

const FLAG_PARAMS = new Set(["hasPr", "blocked", "stale", "noagent", "nopickup", "unknownagent", "noproject"]);
const RANGE_VALUES = new Set(["7d", "30d", "90d", "year", "all", "custom"]);
const COMPLETED_RANGES = new Set(["7d", "30d", "90d", "year"]);
const SORT_VALUES = new Set([
  "updated",
  "created",
  "completed",
  "priority",
  "estimate",
  "identifier",
  "title",
  "state",
  "agent",
  "project",
  "cycle",
]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;

export type IssueViewQueryResult =
  | { ok: true; params: [string, string][] }
  | { ok: false; error: string };

function listValues(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

/**
 * Validate a saved-view query against the real `GET /api/issues` filters.
 * Unknown keys, empty values and malformed enums/dates are rejected so a
 * saved view cannot silently point at unsupported filters.
 */
export function validateIssueViewQuery(query: string): IssueViewQueryResult {
  const raw = query.trim().replace(/^\?/, "");
  if (!raw) return { ok: false, error: "query is empty" };
  if (raw.length > 2000 || /[\u0000-\u001f]/.test(raw)) return { ok: false, error: "query is invalid" };
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { ok: false, error: "query is not a valid URL query string" };
  }
  if (params.size === 0) return { ok: false, error: "query is empty" };
  const entries: [string, string][] = [];
  for (const [key, value] of params) {
    if (!ISSUE_VIEW_PARAMS.has(key)) {
      return { ok: false, error: `unsupported issue filter: ${key}` };
    }
    const trimmed = value.trim();
    if (!trimmed) return { ok: false, error: `${key} cannot be empty` };
    if (trimmed.length > 500) return { ok: false, error: `${key} is too long` };
    if (LIST_PARAMS.has(key)) {
      const items = listValues(trimmed);
      if (items.length === 0 || items.some((item) => item.length > 200)) {
        return { ok: false, error: `invalid ${key} value` };
      }
    } else if (key === "priority" || key === "notPriority") {
      if (listValues(trimmed).some((item) => priorityNumber(item) == null)) {
        return { ok: false, error: `invalid ${key} value` };
      }
    } else if (key === "estimate" || key === "notEstimate") {
      if (listValues(trimmed).some((item) => item.toLowerCase() !== "none" && !/^-?\d+$/.test(item))) {
        return { ok: false, error: `invalid ${key} value` };
      }
    } else if (FLAG_PARAMS.has(key)) {
      if (trimmed !== "0" && trimmed !== "1") return { ok: false, error: `${key} must be 0 or 1` };
    } else if (key === "archived") {
      if (trimmed !== "hide" && trimmed !== "only") return { ok: false, error: "archived must be hide or only" };
    } else if (key === "deleted") {
      if (trimmed !== "hide" && trimmed !== "show") return { ok: false, error: "deleted must be hide or show" };
    } else if (key === "sort") {
      if (!SORT_VALUES.has(trimmed)) return { ok: false, error: `unsupported sort: ${trimmed}` };
    } else if (key === "dir") {
      if (trimmed !== "asc" && trimmed !== "desc") return { ok: false, error: "dir must be asc or desc" };
    } else if (key === "range") {
      if (!RANGE_VALUES.has(trimmed)) return { ok: false, error: `unsupported range: ${trimmed}` };
    } else if (key === "completedRange") {
      if (!COMPLETED_RANGES.has(trimmed)) return { ok: false, error: `unsupported completedRange: ${trimmed}` };
    } else if (key === "from" || key === "to" || key === "completedFrom" || key === "completedTo") {
      if (!DATE_RE.test(trimmed)) return { ok: false, error: `${key} must be an ISO date` };
    } else if (key === "tz") {
      try {
        new Intl.DateTimeFormat("en-GB", { timeZone: trimmed });
      } catch {
        return { ok: false, error: "invalid timezone" };
      }
    } else if (key === "source") {
      if (trimmed !== "all" && !/^[a-z][a-z0-9_-]{0,32}$/i.test(trimmed)) {
        return { ok: false, error: "invalid source" };
      }
    } else if (key === "scope") {
      if (trimmed !== "all" && !/^[A-Za-z0-9._:/#@+-]{1,200}$/.test(trimmed)) {
        return { ok: false, error: "invalid scope" };
      }
    } else if (key === "kind") {
      if (!["pull_request", "issue", "all"].includes(trimmed)) return { ok: false, error: "invalid kind" };
    } else if (key === "page" || key === "limit" || key === "pageSize") {
      const number = Number(trimmed);
      if (!/^\d+$/.test(trimmed) || number < 1 || number > 200) return { ok: false, error: `invalid ${key}` };
    }
    entries.push([key, trimmed]);
  }
  return { ok: true, params: entries };
}

/** Canonical ordering/encoding for duplicate-query comparison. */
export function normalizeIssueViewQuery(query: string): string {
  const raw = query.trim().replace(/^\?/, "");
  if (!raw) return "";
  const params = new URLSearchParams(raw);
  const entries = [...params.entries()].sort(([ak, av], [bk, bv]) => ak.localeCompare(bk) || av.localeCompare(bv));
  return new URLSearchParams(entries).toString();
}

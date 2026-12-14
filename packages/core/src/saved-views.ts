import { priorityLabel } from "./issue-query.ts";

export interface SavedViewDraft {
  name?: string;
  query?: string;
  icon?: string | null;
  pinned?: boolean;
}

export interface GroupableIssue {
  id: string;
  agentKey: string | null;
  projectId: string | null;
  projectName: string | null;
  stateName: string | null;
  stateType: string | null;
  priority: number | null;
}

export interface IssueGroup<T> {
  key: string;
  label: string;
  issues: T[];
}

export const ISSUE_GROUPS = ["agent", "project", "state", "priority"] as const;
export type IssueGroupBy = (typeof ISSUE_GROUPS)[number];

const STATE_TYPE_ORDER = ["triage", "backlog", "unstarted", "started", "completed", "canceled"];

export function pageLimit(raw: string | undefined, fallback = 40, max = 200): number {
  if (raw == null || raw === "" || !/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  if (value < 1 || value > max) return fallback;
  return value;
}

/**
 * Page size for `GET /api/issues`. `pageSize` is the query the clients send;
 * `limit` is the older name. Default 40. Values above 100 are clamped to 100.
 */
export function issuePageSize(query: { pageSize?: string; limit?: string }): number {
  const raw = query.pageSize != null && query.pageSize !== "" ? query.pageSize : query.limit;
  if (raw == null || raw === "" || !/^\d+$/.test(raw)) return 40;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1) return 40;
  return Math.min(value, 100);
}

export function parseSavedViewBody(
  body: Record<string, unknown>,
  mode: "create" | "patch",
): { ok: true; value: SavedViewDraft } | { ok: false; error: string } {
  const value: SavedViewDraft = {};
  if (mode === "create" || "name" in body) {
    if (typeof body.name !== "string") return { ok: false, error: "name must be 1-80 characters" };
    const name = body.name.trim();
    if (name.length < 1 || name.length > 80) return { ok: false, error: "name must be 1-80 characters" };
    value.name = name;
  }
  if (mode === "create" || "query" in body) {
    const raw = body.query == null ? "" : body.query;
    if (typeof raw !== "string" || raw.length > 2000 || /[\u0000-\u001f]/.test(raw)) {
      return { ok: false, error: "query must be a string" };
    }
    value.query = raw.trim().replace(/^\?/, "");
  }
  if ("icon" in body) {
    if (body.icon == null || body.icon === "") value.icon = null;
    else if (typeof body.icon !== "string" || body.icon.trim().length > 16) {
      return { ok: false, error: "icon must be 16 characters or fewer" };
    } else value.icon = body.icon.trim();
  }
  if ("pinned" in body) {
    if (typeof body.pinned !== "boolean") return { ok: false, error: "pinned must be true or false" };
    value.pinned = body.pinned;
  }
  if (mode === "patch" && Object.keys(value).length === 0) return { ok: false, error: "nothing to update" };
  return { ok: true, value };
}

export function parseReorderIds(body: Record<string, unknown>): { ok: true; ids: string[] } | { ok: false; error: string } {
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length > 200) return { ok: false, error: "ids must be a list of view ids" };
  if (ids.some((id) => typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    return { ok: false, error: "ids must be a list of view ids" };
  }
  if (new Set(ids).size !== ids.length) return { ok: false, error: "ids must be unique" };
  return { ok: true, ids };
}

export function isIssueGroup(value: string | null): value is IssueGroupBy {
  return ISSUE_GROUPS.includes(value as IssueGroupBy);
}

export function groupIssues<T extends GroupableIssue>(issues: readonly T[], by: IssueGroupBy): IssueGroup<T>[] {
  const buckets = new Map<string, { key: string; label: string; issues: T[]; rank: number }>();
  for (const issue of issues) {
    const slot = slotFor(issue, by);
    const bucket = buckets.get(slot.key) ?? { key: slot.key, label: slot.label, issues: [], rank: slot.rank };
    bucket.issues.push(issue);
    buckets.set(slot.key, bucket);
  }
  return [...buckets.values()]
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
    .map(({ key, label, issues: grouped }) => ({ key, label, issues: grouped }));
}

function slotFor(issue: GroupableIssue, by: IssueGroupBy): { key: string; label: string; rank: number } {
  if (by === "agent") {
    const key = issue.agentKey ?? "";
    return { key: `agent:${key}`, label: key || "No agent", rank: key ? 0 : 1 };
  }
  if (by === "project") {
    const key = issue.projectId ?? "";
    return { key: `project:${key}`, label: issue.projectName || "No project", rank: key ? 0 : 1 };
  }
  if (by === "priority") {
    const value = issue.priority ?? 99;
    return { key: `priority:${value}`, label: priorityLabel(issue.priority), rank: value };
  }
  const type = (issue.stateType ?? "").toLowerCase();
  const name = issue.stateName || issue.stateType || "No state";
  const typeRank = STATE_TYPE_ORDER.indexOf(type);
  return { key: `state:${type}:${name}`, label: name, rank: typeRank === -1 ? 50 : typeRank };
}
